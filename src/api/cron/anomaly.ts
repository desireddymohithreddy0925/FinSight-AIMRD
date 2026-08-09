import { spawn } from "child_process";
import path from "path";
import logger from "../../lib/logger.js";
import admin from "firebase-admin";

/**
 * Runs the daily cron job for anomaly detection using Isolation Forests
 * Spawns a child python process to run scikit-learn models over recent transactions.
 */
export async function runAnomalyDetectionCron() {
  logger.info("Starting daily anomaly detection cron job");

  try {
    const db = admin.firestore();
    
    // In a real scenario, we'd iterate over all active users.
    // For demonstration, we fetch recent transactions for a specific tenant scope.
    // This query pulls the last 30 days of transactions.
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    
    const transactionsSnapshot = await db
      .collection("transactions")
      .where("date", ">=", thirtyDaysAgo.toISOString())
      .get();

    if (transactionsSnapshot.empty) {
      logger.info("No recent transactions found for anomaly detection.");
      return;
    }

    const transactions = transactionsSnapshot.docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    // Group transactions by user
    const userTransactions: Record<string, any[]> = {};
    transactions.forEach(t => {
      const uid = t.tenantId || "unknown";
      if (!userTransactions[uid]) userTransactions[uid] = [];
      userTransactions[uid].push(t);
    });

    // Run the Python script for each user's data
    for (const [uid, txs] of Object.entries(userTransactions)) {
      if (txs.length < 5) continue; // Not enough data

      const pythonScriptPath = path.resolve(process.cwd(), "scripts/anomaly_detection.py");
      const pyProcess = spawn("python3", [pythonScriptPath]);

      let outputData = "";
      let errorData = "";

      pyProcess.stdout.on("data", (data) => {
        outputData += data.toString();
      });

      pyProcess.stderr.on("data", (data) => {
        errorData += data.toString();
      });

      pyProcess.on("close", async (code) => {
        if (code !== 0) {
          logger.error(`Python script exited with code ${code}`, { error: errorData });
          return;
        }

        try {
          const result = JSON.parse(outputData);
          if (result.success && result.anomalies.length > 0) {
            // Write the anomalies to a new AnomalyAlert schema in Firestore
            const batch = db.batch();
            
            result.anomalies.forEach((anomaly: any) => {
              const alertRef = db.collection("anomaly_alerts").doc();
              batch.set(alertRef, {
                userId: uid,
                transactionId: anomaly.transaction_id,
                amount: anomaly.amount,
                score: anomaly.anomaly_score,
                reason: anomaly.reason,
                status: "UNREAD",
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
              });
            });

            await batch.commit();
            logger.info(`Detected and saved ${result.anomalies.length} anomalies for user ${uid}`);
          }
        } catch (e) {
          logger.error("Failed to parse Python script output", { output: outputData });
        }
      });

      // Write data to stdin of the python process
      pyProcess.stdin.write(JSON.stringify(txs));
      pyProcess.stdin.end();
    }

  } catch (error: any) {
    logger.error("CRON_ANOMALY_ERROR", { message: error.message });
  }
}
