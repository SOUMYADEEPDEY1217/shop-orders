# Shop Orders

An order management web and worker application designed for **AWS Elastic Beanstalk** (`t4g.micro`, ARM64, AL2023), **Amazon RDS for PostgreSQL** (private, Single-AZ `db.t4g.micro`), and **Amazon SQS** (with a dead-letter queue).

## Architecture

```text
Browser (HTML / CSS / JS UI)
   │
   ▼
Elastic Beanstalk Web Tier (shop-web, EC2 t4g.micro ARM64, ROLE=web)
   ├──► Private RDS PostgreSQL (port 5432, SSL w/ AWS CA bundle, status: "pending")
   └──► Amazon SQS Main Queue (+ Dead-Letter Queue)
              │
              ▼  (aws-sqsd polls and POSTs to /)
Elastic Beanstalk Worker Tier (shop-worker, EC2 t4g.micro ARM64, ROLE=worker)
   └──► Private RDS PostgreSQL (idempotently marks order "processed")
```

- **Security:**
  - RDS is private (`PubliclyAccessible: false`) and allows TCP `5432` **only** from the app security group (`<APP_SG_ID>`).
  - Connections to RDS use TLS/SSL with `rejectUnauthorized: true` and the AWS RDS global CA bundle (`certs/global-bundle.pem`).
  - No secrets, AWS keys, or DB passwords are stored in this repository.
  - Both Elastic Beanstalk environments run with EC2 Launch Templates and IMDSv2 enforced (`DisableIMDSv1: true`).

## Project Structure

```text
├── public/                 # Static HTML, CSS, and vanilla JS UI (light/dark mode, search, filter, auto-refresh)
├── src/
│   ├── config.js           # Environment variable loader
│   ├── db.js               # PostgreSQL pool with AWS CA bundle TLS support
│   ├── migrate.js          # Idempotent SQL migration runner
│   ├── migrations/
│   │   └── 001_init.sql    # Orders table schema
│   ├── server.js           # Entrypoint (ROLE=web or ROLE=worker; web runs safe startup migration)
│   ├── sqs.js              # SQS producer client
│   ├── validation.js       # Input validation & worker payload parsing
│   ├── web-app.js          # Express web server & REST API
│   └── worker-app.js       # Express worker server (POST / handler for aws-sqsd)
├── test/
│   └── app.test.js         # Unit & integration tests (mocked DB and SQS)
├── certs/
│   └── global-bundle.pem   # Public AWS RDS trust store CA bundle (not a secret)
├── .ebignore
├── .gitignore
├── package.json
└── package-lock.json
```

## Local Setup & Tests

Requirements: **Node.js >= 22**

```bash
npm install
npm test
```

The test suite runs with Node's built-in test runner (`node --test`) using a mocked database and mocked SQS client — no AWS account is required.

To download or refresh the public AWS RDS CA bundle:

```bash
curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o certs/global-bundle.pem
```

## Environment Variables

| Variable | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `ROLE` | No | `web` | `web` (serves UI & API) or `worker` (handles `POST /` from `aws-sqsd`) |
| `PORT` | No | `3000` | Port to listen on (set automatically by Elastic Beanstalk) |
| `AWS_REGION` | No | `<AWS_REGION>` (e.g. `ap-south-1`) | Region for the SQS queue |
| `SQS_QUEUE_URL` | Yes (web) | — | `https://sqs.<AWS_REGION>.amazonaws.com/<ACCOUNT_ID>/<QUEUE_NAME>` |
| `PGHOST` | Yes | — | `<DB_INSTANCE>.<ID>.<AWS_REGION>.rds.amazonaws.com` |
| `PGPORT` | No | `5432` | PostgreSQL port |
| `PGDATABASE` | Yes | — | Database name (e.g. `shoporders`) |
| `PGUSER` | Yes | — | Database username (e.g. `shopadmin`) |
| `PGPASSWORD` | Yes | — | Database password (injected at runtime; never committed) |
| `DB_SSL` | No | `true` for remote hosts | Enable/disable TLS to PostgreSQL |
| `DB_SSL_CA_PATH` | No | `certs/global-bundle.pem` | Path to the AWS RDS CA bundle |
| `RUN_MIGRATIONS` | No | `true` (web only) | Set to `false` to skip automatic idempotent migration on startup |

## API Endpoints

- **Web (`ROLE=web`):**
  - `GET /health` — Health check (`200 OK`)
  - `GET /api/orders?limit=100` — List orders (parameterized SQL)
  - `POST /api/orders` — Validate input, save as `"pending"`, send ID to SQS (`201`, or `202` with warning if queueing fails)
- **Worker (`ROLE=worker`):**
  - `GET /health` — Health check (`200 OK`)
  - `POST /` — Marks order `"processed"` idempotently (`200` on first or duplicate delivery, `400` invalid payload, `404` missing order)

## Deploying to Elastic Beanstalk

1. Package the app without `node_modules/`, `test/`, `.env*`, or secrets (include `package.json`, `package-lock.json`, `src/`, `public/`, and `certs/global-bundle.pem`).
2. Upload the zip to your Elastic Beanstalk S3 bucket (`s3://<EB_BUCKET>/<BUNDLE>.zip`).
3. Register a new application version on `<APP_NAME>` and update your web environment (`<WEB_ENV_NAME>`) and/or worker environment (`<WORKER_ENV_NAME>`).
4. Verify the web environment URL (`http://<WEB_ENV_URL>`) responds `200 OK` on `/health`, and confirm test orders transition from `"pending"` to `"processed"` with `0` messages in the dead-letter queue.

## Cleanup

To stop recurring AWS charges when finished:

1. Terminate Elastic Beanstalk environments (`<WEB_ENV_NAME>` and `<WORKER_ENV_NAME>`) and delete application `<APP_NAME>`.
2. Delete RDS instance `<DB_INSTANCE>` (choose whether to skip the final snapshot).
3. Delete SQS queues `<QUEUE_NAME>` and `<DLQ_NAME>`.
4. Delete security groups `<DB_SG_ID>` and `<APP_SG_ID>` (after instances and RDS are terminated).
5. Empty and delete S3 bucket `<EB_BUCKET>` if no longer needed.
6. Remove local temporary password files (e.g. `~/.shop-db-pass`).
