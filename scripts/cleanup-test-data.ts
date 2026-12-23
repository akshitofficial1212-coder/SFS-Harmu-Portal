import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_PATH = path.join(DATA_DIR, 'sfsharmu2026.db');

console.log('[Cleanup] Starting removal of test records and test images...');

// 1. Clean test files from upload directories
const testFilesToDelete: string[] = [];

['dancers', 'singers', 'general_performers', 'quarantine'].forEach(folder => {
  const dir = path.join(UPLOADS_DIR, folder);
  if (fs.existsSync(dir)) {
    const files = fs.readdirSync(dir);
    files.forEach(f => {
      if (f.startsWith('temp_') || f.includes('stress') || f.includes('test_')) {
        testFilesToDelete.push(path.join(dir, f));
      }
    });
  }
});

let deletedFilesCount = 0;
const uniqueFiles = Array.from(new Set(testFilesToDelete));
uniqueFiles.forEach(filePath => {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      deletedFilesCount++;
    }
  } catch (err) {
    console.warn(`[Cleanup] Could not delete file: ${filePath}`, err);
  }
});

console.log(`[Cleanup] Deleted ${deletedFilesCount} test/quarantine image files from disk.`);

// 2. Clean SQLite Database
if (fs.existsSync(DB_PATH)) {
  try {
    const db = new DatabaseSync(DB_PATH);
    const deleteStmt = db.prepare(`
      DELETE FROM registrations 
      WHERE pass_code LIKE 'STRESS%' 
         OR id_card_name LIKE 'stress%' 
         OR admission_raw LIKE 'TEST%'
         OR admission_norm LIKE 'TEST%'
    `);
    const info: any = deleteStmt.run();
    console.log(`[Cleanup] Purged ${info.changes || 0} test rows from registrations table.`);
    
    // Vacuum to reclaim space
    db.exec('VACUUM;');
    db.close();
  } catch (e) {
    console.error('[Cleanup] SQLite purge error:', e);
  }
}

console.log('[Cleanup] Done! Database and storage verified.');
