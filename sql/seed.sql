USE crashecho_db;

INSERT INTO ThresholdRule (audioClass, minConfidence, severityTier)
VALUES
  ('Metal Impact', 85.00, 'Red'),
  ('Glass Shatter', 80.00, 'Orange'),
  ('Plastic Bumper Crack', 75.00, 'Yellow')
ON DUPLICATE KEY UPDATE
  minConfidence = VALUES(minConfidence),
  severityTier = VALUES(severityTier);

INSERT IGNORE INTO Vehicle (plateNumber, model, latitude, longitude, lastLocationUpdate, status)
VALUES
  ('TBA1234', 'Perodua Myvi', 5.330200, 103.140800, NOW(), 'Active'),
  ('TBB5678', 'Proton Saga', 5.398200, 103.089400, NOW(), 'Active');

INSERT IGNORE INTO EdgeDevice (macAddress, location, deviceStatus, vehicleId)
SELECT 'AA:BB:CC:DD:EE:01', 'Dashboard Center', 'Active', vehicleId
FROM Vehicle
WHERE plateNumber = 'TBA1234'
LIMIT 1;
