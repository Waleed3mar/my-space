import requests
import os
import zipfile
import shutil
import time

# Configuration
API_URL = "http://127.0.0.1:18472/api/mods/install"
TEST_ENV = "./test_env"
GAME_DIR = os.path.join(TEST_ENV, "Skyrim")
DATA_DIR = os.path.join(GAME_DIR, "Data/Meshes/Actors")
MOD_SOURCE = os.path.join(TEST_ENV, "downloads")
MOD_FILE = os.path.abspath(os.path.join(MOD_SOURCE, "TestMod.zip"))

def setup_env():
    # Clean up previous run
    if os.path.exists(TEST_ENV):
        shutil.rmtree(TEST_ENV)
    
    os.makedirs(GAME_DIR, exist_ok=True)
    os.makedirs(MOD_SOURCE, exist_ok=True)
    
    # Create a dummy zip file corresponding to the rule
    # Rule looks for "scripts/body"
    print(f"Creating dummy mod at {MOD_FILE}")
    with zipfile.ZipFile(MOD_FILE, 'w') as zipf:
        # Explicitly create the directory structure first (some zip tools need this)
        # But actually, writestr with forward slashes is usually enough.
        # Let's try adding the folder explicitly to be safe.
        zfi = zipfile.ZipInfo("scripts/body/")
        zipf.writestr(zfi, "") # Create folder
        zipf.writestr("scripts/body/animation.hkx", "DUMMY CONTENT")

def run_test():
    setup_env()
    
    print("Sending API Request...")
    payload = {
        "file_path": MOD_FILE,
        "game": "Skyrim"
    }
    
    try:
        response = requests.post(API_URL, json=payload)
        print(f"Status Code: {response.status_code}")
        print(f"Response: {response.json()}")
        
        if response.status_code == 200:
            print("Installation started... waiting for background task.")
            time.sleep(2) # Wait for background task
            
            # Verification
            expected_file = os.path.join(DATA_DIR, "body/animation.hkx")
            if os.path.exists(expected_file):
                print(f"SUCCESS: File found at {expected_file}")
            else:
                print(f"FAILURE: File NOT found at {expected_file}")
                # Debug: check what IS there
                print("Contents of Data dir:")
                for root, dirs, files in os.walk(GAME_DIR):
                    print(root, files)
        else:
            print("API Call Failed")
            
    except Exception as e:
        print(f"Test Exception: {e}")

if __name__ == "__main__":
    run_test()
