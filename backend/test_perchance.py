import requests
import json

BASE_URL = "http://localhost:18472"

def test_save_session():
    url = f"{BASE_URL}/api/tools/perchance/save"
    
    metadata = {
        "title": "Test Session",
        "prompt": "Cyberpunk city",
        "seed": "12345",
        "generator_url": "https://perchance.org/cyber-gen"
    }
    
    # Create a dummy image
    with open("test_image.jpg", "wb") as f:
        f.write(b"fake image content")
        
    files = [
        ('files', ('test_image.jpg', open('test_image.jpg', 'rb'), 'image/jpeg'))
    ]
    
    data = {
        "metadata": json.dumps(metadata)
    }
    
    try:
        response = requests.post(url, data=data, files=files)
        print(f"Status Code: {response.status_code}")
        print(f"Response: {response.json()}")
        
        if response.status_code == 200:
            print("✅ Save SUCCESS")
        else:
            print("❌ Save FAILED")
            
    except Exception as e:
        print(f"Error: {e}")

def test_list_sessions():
    url = f"{BASE_URL}/api/tools/perchance"
    response = requests.get(url)
    print("Verifying List...")
    if response.status_code == 200:
        data = response.json()
        print(f"Server returned {len(data)} sessions.")
        if len(data) > 0:
             print("✅ List Verification SUCCESS")
        else:
             print("⚠️ List Empty (might be okay if save failed)")
    else:
        print("❌ List FAILED")

if __name__ == "__main__":
    test_save_session()
    test_list_sessions()
