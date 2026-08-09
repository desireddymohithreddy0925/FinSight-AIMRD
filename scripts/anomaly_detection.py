import sys
import json
import numpy as np
from sklearn.ensemble import IsolationForest

def detect_anomalies(transactions):
    """
    Takes a list of transaction dictionaries (with at least 'amount' and 'timestamp')
    and runs Isolation Forest to flag anomalies.
    """
    if not transactions or len(transactions) < 5:
        # Not enough data for meaningful anomaly detection
        return []

    # Extract amounts for the model
    # Reshaping to 2D array as required by scikit-learn
    amounts = np.array([float(t.get('amount', 0)) for t in transactions]).reshape(-1, 1)

    # Initialize Isolation Forest
    # contamination is the expected proportion of outliers in the data set
    model = IsolationForest(n_estimators=100, contamination=0.05, random_state=42)
    
    # Fit the model and predict anomalies (-1 for anomaly, 1 for normal)
    predictions = model.fit_predict(amounts)
    
    anomalies = []
    for i, pred in enumerate(predictions):
        if pred == -1:
            anomalies.append({
                "transaction_id": transactions[i].get('id'),
                "amount": transactions[i].get('amount'),
                "anomaly_score": float(model.decision_function([amounts[i]])[0]),
                "reason": "Unusual spending pattern detected based on historical baseline."
            })
            
    return anomalies

if __name__ == "__main__":
    # Expecting JSON string of transactions passed via stdin
    input_data = sys.stdin.read()
    try:
        transactions = json.loads(input_data)
        outliers = detect_anomalies(transactions)
        print(json.dumps({"success": True, "anomalies": outliers}))
    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))
        sys.exit(1)
