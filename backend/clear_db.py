from database import get_db_connection

def clear_data():
    conn = get_db_connection()
    c = conn.cursor()
    c.execute("DELETE FROM ai_session_images")
    c.execute("DELETE FROM ai_sessions")
    conn.commit()
    conn.close()
    print("Database cleared.")

if __name__ == "__main__":
    clear_data()
