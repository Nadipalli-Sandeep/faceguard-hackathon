/**
 * offlineStorage.js
 * SQLite-based attendance storage with AWS sync + purge on connectivity restore
 */
import SQLite from 'react-native-sqlite-storage';
import NetInfo from '@react-native-community/netinfo';

const db = SQLite.openDatabase({ name: 'attendance.db', location: 'default' });
const AWS_SYNC_URL = 'https://YOUR_API_GATEWAY.execute-api.ap-south-1.amazonaws.com/sync';

// Initialize table
db.executeSql(`CREATE TABLE IF NOT EXISTS attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  confidence REAL NOT NULL,
  embedding_hash TEXT,
  synced INTEGER DEFAULT 0,
  sync_attempts INTEGER DEFAULT 0
)`);

/**
 * Save an attendance record locally
 */
export async function saveAttendanceRecord({ employeeId, timestamp, confidence, embeddingHash }) {
  return new Promise((resolve, reject) => {
    db.executeSql(
      'INSERT INTO attendance (employee_id, timestamp, confidence, embedding_hash) VALUES (?, ?, ?, ?)',
      [employeeId, timestamp, confidence, embeddingHash || ''],
      () => {
        resolve(true);
        trySync(); // Attempt sync in background
      },
      (_, err) => reject(err)
    );
  });
}

/**
 * Get all unsynced records
 */
function getUnsyncedRecords() {
  return new Promise((resolve, reject) => {
    db.executeSql(
      'SELECT * FROM attendance WHERE synced = 0 AND sync_attempts < 3',
      [],
      (_, results) => {
        const rows = [];
        for (let i = 0; i < results.rows.length; i++) rows.push(results.rows.item(i));
        resolve(rows);
      },
      (_, err) => reject(err)
    );
  });
}

/**
 * Mark records as synced and purge from local DB
 */
function purgeRecords(ids) {
  return new Promise((resolve, reject) => {
    db.executeSql(
      `DELETE FROM attendance WHERE id IN (${ids.join(',')})`,
      [],
      () => resolve(),
      (_, err) => reject(err)
    );
  });
}

/**
 * Attempt to sync unsynced records when network is available
 */
export async function trySync() {
  const netState = await NetInfo.fetch();
  if (!netState.isConnected) return;

  const records = await getUnsyncedRecords();
  if (records.length === 0) return;

  try {
    const response = await fetch(AWS_SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    });

    if (response.ok) {
      const syncedIds = records.map(r => r.id);
      await purgeRecords(syncedIds);
      console.log(`Synced and purged ${syncedIds.length} records.`);
    } else {
      await incrementSyncAttempts(records.map(r => r.id));
    }
  } catch (e) {
    await incrementSyncAttempts(records.map(r => r.id));
    console.error('Sync failed:', e);
  }
}

function incrementSyncAttempts(ids) {
  return new Promise((resolve) => {
    db.executeSql(
      `UPDATE attendance SET sync_attempts = sync_attempts + 1 WHERE id IN (${ids.join(',')})`,
      [],
      () => resolve(),
      () => resolve()
    );
  });
}

// Listen for network restore and auto-sync
NetInfo.addEventListener(state => {
  if (state.isConnected) trySync();
});
