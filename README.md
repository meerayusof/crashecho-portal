# CrashEcho Web Portal

Full web portal for **CrashEcho: Acoustic Vehicle Collision Detection Model** (Universiti Malaysia Terengganu, FSKM). Built with Node.js, Express, MySQL, PDFKit, ExcelJS, Google Maps JavaScript API, and vanilla HTML/CSS/JavaScript.

## RTM Coverage (Web Portal Complete)

| ID | Scope | Status |
| :--- | :--- | :--- |
| FR-008 | Edge alert ingestion API (`POST /api/alerts`), JSON telemetry, MySQL save | Done (Web API) |
| FR-009 | Empty-until-crash alerts dashboard sorted by severity with detail drawer | Done |
| FR-010 | Atomic `Acknowledge` update + `ActionLog` insert | Done |
| FR-011 | Real-time vehicle location map via Google Maps using registered and alert coordinates | Done |
| FR-012 | Marker details, paired device ID, latest alert link, fallback coordinates | Done |
| FR-013 | Bcrypt login, role separation (HTTP 401/403), logout | Done |
| FR-014 | Vehicle full CRUD with unique uppercase plate checks | Done |
| FR-015 | EdgeDevice full CRUD with MAC validation and single pairing | Done |
| FR-016 | User full CRUD with bcrypt hashing and self-delete block | Done |
| FR-019 | Historical incident report filtering by date and severity + Grey telemetry count | Done |
| FR-020 | PDF report export with `ActionLog` audit entry | Done |
| FR-021 | Excel (`.xlsx`) report export with `ActionLog` audit entry | Done |
| NFR-004 | Salted bcrypt passwords and protected role-based APIs | Done |
| NFR-010 | Clean desktop layout at 1280x720 and 1920x1080 | Done |

Remaining scope (hardware edge unit): `UC-001` and `UC-002` (`FR-001` to `FR-007`, `FR-022`).

## Local Setup

1. Install **Node.js** and **XAMPP** (Apache + MySQL).
2. Start **Apache** and **MySQL** in XAMPP.
3. In phpMyAdmin, create `crashecho_db`, then run `sql/schema.sql` and `sql/seed.sql`.
4. Copy `.env.example` to `.env`, set `DB_PASSWORD` if needed, and optionally add your `GOOGLE_MAPS_API_KEY`.
5. Run:
   ```bash
   npm install
   node seed-demo.js
   node server.js
