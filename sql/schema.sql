CREATE DATABASE IF NOT EXISTS crashecho_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE crashecho_db;

CREATE TABLE IF NOT EXISTS `User` (
  userId INT AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(50) NOT NULL UNIQUE,
  passwordHash VARCHAR(255) NOT NULL,
  role ENUM('TrafficOfficer', 'DeviceManager') NOT NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active'
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS Vehicle (
  vehicleId INT AUTO_INCREMENT PRIMARY KEY,
  plateNumber VARCHAR(20) NOT NULL UNIQUE,
  model VARCHAR(100) NOT NULL,
  latitude DECIMAL(9, 6) NULL,
  longitude DECIMAL(9, 6) NULL,
  lastLocationUpdate DATETIME NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active'
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS EdgeDevice (
  deviceId INT AUTO_INCREMENT PRIMARY KEY,
  macAddress VARCHAR(17) NOT NULL UNIQUE,
  location VARCHAR(100) NOT NULL,
  deviceStatus ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
  vehicleId INT NULL UNIQUE,
  CONSTRAINT fk_device_vehicle
    FOREIGN KEY (vehicleId) REFERENCES Vehicle(vehicleId)
    ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ThresholdRule (
  ruleId INT AUTO_INCREMENT PRIMARY KEY,
  audioClass VARCHAR(50) NOT NULL UNIQUE,
  minConfidence DECIMAL(5, 2) NOT NULL,
  severityTier ENUM('Red', 'Orange', 'Yellow') NOT NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS NotificationLog (
  alertId INT AUTO_INCREMENT PRIMARY KEY,
  eventId VARCHAR(64) NOT NULL UNIQUE,
  vehicleId INT NULL,
  deviceId INT NULL,
  timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  audioClass VARCHAR(50) NOT NULL,
  confidenceScore DECIMAL(5, 2) NOT NULL,
  severityTier ENUM('Red', 'Orange', 'Yellow') NOT NULL,
  latitude DECIMAL(9, 6) NULL,
  longitude DECIMAL(9, 6) NULL,
  alertStatus ENUM('Pending', 'Acknowledged', 'Driver Cancelled') NOT NULL DEFAULT 'Pending',
  CONSTRAINT fk_notif_vehicle
    FOREIGN KEY (vehicleId) REFERENCES Vehicle(vehicleId)
    ON DELETE SET NULL,
  CONSTRAINT fk_notif_device
    FOREIGN KEY (deviceId) REFERENCES EdgeDevice(deviceId)
    ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS ActionLog (
  actionId INT AUTO_INCREMENT PRIMARY KEY,
  userId INT NULL,
  alertId INT NULL,
  deviceId INT NULL,
  timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actionType VARCHAR(40) NOT NULL,
  remarks TEXT NULL,
  CONSTRAINT fk_action_user
    FOREIGN KEY (userId) REFERENCES `User`(userId)
    ON DELETE SET NULL,
  CONSTRAINT fk_action_alert
    FOREIGN KEY (alertId) REFERENCES NotificationLog(alertId)
    ON DELETE SET NULL,
  CONSTRAINT fk_action_device
    FOREIGN KEY (deviceId) REFERENCES EdgeDevice(deviceId)
    ON DELETE SET NULL
) ENGINE=InnoDB;
