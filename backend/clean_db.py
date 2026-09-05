import json
from database import get_db_connection

conn = get_db_connection()
cursor = conn.execute("SELECT value FROM global_settings WHERE key='home_config'")
row = cursor.fetchone()
if row:
    val = row[0]
    print(f"Current value: {val[:100]}...")
    try:
        parsed1 = json.loads(val)
        if isinstance(parsed1, dict) and "value" in parsed1:
            fixed_val = parsed1["value"]
            conn.execute("UPDATE global_settings SET value=? WHERE key='home_config'", (fixed_val,))
            conn.commit()
            print("Fixed successfully!")
        else:
            print("Already fixed or different format.")
    except Exception as e:
        print(f"Error parsing: {e}")
conn.close()
