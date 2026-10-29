const db = require('better-sqlite3')('C:/Users/Anxiety/AppData/Roaming/facultymind/facultymind.db');
db.prepare("UPDATE settings SET value = 'ollama' WHERE key = 'active_model'").run();
console.log('Database successfully updated to use Ollama!');
process.exit(0);
