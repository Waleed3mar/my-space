import json
import os
import shutil
import tempfile
import patoolib
from database import get_db_connection

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RULES_FILE = os.path.join(BASE_DIR, "rules.json")

def load_rules():
    if not os.path.exists(RULES_FILE):
        return {}
    try:
        with open(RULES_FILE, 'r') as f:
            return json.load(f)
    except Exception as e:
        print(f"Error loading rules: {e}")
        return {}

def process_mod_file(file_path, game_name, return_details=False):
    rules = load_rules()
    games = rules.get("games", {})
    
    if game_name not in games:
        raise ValueError(f"Game '{game_name}' not configured in rules.")
    
    print(f"Processing {file_path} for {game_name}...")
    
    game_config = games[game_name]
    game_root = game_config.get("root_path")
    if game_root and not os.path.isabs(game_root):
        game_root = os.path.abspath(os.path.join(BASE_DIR, game_root))
    
    # Create temp dir for extraction
    temp_dir = tempfile.mkdtemp()
    installed_type = "Unknown"
    final_destination = ""
    mod_name = os.path.basename(file_path)
    backup_path = None
    new_destination_installed = False
    
    try:
        # Extract archive
        print(f"Extracting to {temp_dir}...")
        patoolib.extract_archive(file_path, outdir=temp_dir)
        
        # Analyze and Match Rules
        matched_rule = None
        matched_path = None
        
        for rule in game_config.get("rules", []):
            target_folder = rule.get("contains_folder")
            
            # Walk through temp dir to find the target folder
            for root, dirs, files in os.walk(temp_dir):
                print(f"DEBUG WALK | Root: {root} | Dirs: {dirs} | Files: {files}")
                
                for d in dirs:
                    full_path = os.path.join(root, d)
                    rel_path = os.path.relpath(full_path, temp_dir).replace("\\", "/")
                    
                    if rel_path.lower() == target_folder.lower():
                        matched_rule = rule
                        matched_path = full_path
                        print(f"DEBUG MATCH | Found match: {rel_path} -> {matched_path}")
                        break
                if matched_rule:
                    break
            
            if matched_rule:
                break
        
        if matched_rule:
            installed_type = matched_rule.get("type", "Generic")
            target_rel_path = matched_rule.get("target")
            if not game_root:
                raise ValueError(f"Game '{game_name}' has no root_path configured.")
            if not target_rel_path:
                raise ValueError("Matched mod rule has no target path configured.")
            destination_parent = os.path.join(game_root, target_rel_path)
            game_root_abs = os.path.normcase(os.path.abspath(game_root))
            destination_parent_abs = os.path.normcase(os.path.abspath(destination_parent))
            try:
                if os.path.commonpath([game_root_abs, destination_parent_abs]) != game_root_abs:
                    raise ValueError("Mod rule target escapes the configured game root.")
            except ValueError:
                raise ValueError("Mod rule target escapes the configured game root.")
            
            # Ensure destination parent exists
            os.makedirs(destination_parent, exist_ok=True)
            
            # Determine final destination path (avoid collisions)
            # Default: Move the CONTENTS of the matched folder to the destination
            # Or move the folder itself? Rule says "move_to" "Data/Meshes/Actors". 
            # If the zip has "scripts/body" and we match that, usually we merge contents. 
            # For this simple prototype, let's move the matched folder INTO the target.
            
            folder_name = os.path.basename(matched_path)
            final_destination = os.path.join(destination_parent, folder_name)
            
            if os.path.exists(final_destination):
                # Keep the previous installation until the replacement and DB
                # record both succeed. This prevents a failed move/record from
                # destroying the last known-good destination.
                backup_path = os.path.join(temp_dir, "__previous_destination__")
                shutil.move(final_destination, backup_path)
            
            print(f"Moving {matched_path} to {final_destination}")
            shutil.move(matched_path, final_destination)
            new_destination_installed = True
            
            print(f"Successfully installed {mod_name} as {installed_type}")
            
            # Record in Database
            conn = get_db_connection()
            try:
                cursor = conn.cursor()
                cursor.execute('''
                    INSERT INTO installed_mods (mod_name, game_name, mod_type, install_path)
                    VALUES (?, ?, ?, ?)
                ''', (mod_name, game_name, installed_type, final_destination))
                mod_id = cursor.lastrowid
                conn.commit()
            finally:
                conn.close()
            # The replacement is now durable. The backup remains inside the
            # extraction temp directory and is removed by the normal cleanup.
            backup_path = None
            new_destination_installed = False

            message = f"Success: Installed '{mod_name}' as '{installed_type}' to '{final_destination}'"
            if return_details:
                return {
                    "installed": True,
                    "message": message,
                    "mod_id": mod_id,
                    "mod_name": mod_name,
                    "mod_type": installed_type,
                    "install_path": final_destination,
                }
            return message
            
        else:
            print("No matching rules found for this archive layout.")
            message = "Warning: No rules matched. Files were extracted but not moved."
            if return_details:
                return {"installed": False, "message": message}
            return message

    except Exception as e:
        print(f"Error processing mod: {e}")
        if backup_path and os.path.exists(backup_path):
            if final_destination and os.path.exists(final_destination):
                if os.path.isdir(final_destination):
                    shutil.rmtree(final_destination)
                else:
                    os.remove(final_destination)
            os.makedirs(os.path.dirname(final_destination), exist_ok=True)
            shutil.move(backup_path, final_destination)
            backup_path = None
        elif new_destination_installed and final_destination and os.path.exists(final_destination):
            # A fresh install that fails before the DB record is durable must not
            # leave untracked mod files behind.
            if os.path.isdir(final_destination):
                shutil.rmtree(final_destination, ignore_errors=True)
            else:
                try:
                    os.remove(final_destination)
                except OSError:
                    pass
        raise
    finally:
        # Temp cleanup is best-effort and must never turn a successfully committed
        # installation into an apparent failure.
        if os.path.exists(temp_dir):
            shutil.rmtree(temp_dir, ignore_errors=True)

    return "Processing completed."
