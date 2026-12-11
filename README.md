Payments API — Production AWS & Kubernetes Architecture

1. Architecture Overview

This repository provisions a containerized Node.js microservice (`payments-api`) running on Amazon EKS with automated CI/CD, keyless IAM authentication, Prometheus/Grafana metrics, and CloudWatch centralized logging.

Architecture

    User(("HTTPS Clients")) --> ALB
    Repo --> GHA
    GHA -- "AssumeRoleWithWebIdentity" --> OIDC
    GHA -- "Push Immutable Image" --> ECR
    GHA -- "kubectl rollout" --> EKS
    ALB --> Pods
    Pods -. "Pull Image" .-> ECR
    ESO -- "Fetch Secrets (IRSA)" --> SM
    ESO -- "Sync K8s Secret" --> Pods
    FB -- "Ship JSON Logs (IRSA)" --> CW
    Prom -- "Scrape :3000/metrics" --> Pods
    Graf -- "Query Metrics" --> Prom

[HTTPS User] ---> [AWS ALB (Public Subnets, TLS 1.3)]
                        |
                        v
            [EKS Private Subnets (3 AZs)]
            +-------------------------------------------------------+
            |  payments-api Pods (Port 3000, Non-Root, HPA 3-10)    |
            |   |-- /healthz & /readyz  <--- ALB Target Group       |
            |   |-- /metrics            <--- Prometheus + Grafana   |
            |   |-- stdout (JSON)       ---> Fluent Bit ---> CloudWatch Logs
            |   +-- Env from Secret     <--- External Secrets Operator ---> AWS Secrets Manager
            +-------------------------------------------------------+
                        ^
                        | (OIDC Keyless Auth + Immutable Image Tag)
            [GitHub Actions CI/CD] ---> [Amazon ECR (Scanned + KMS)]




2. Repository Structure

payments-api-platform/
├── .github/
│   └── workflows/
│       ├── ci-cd.yml
│       └── terraform.yml
├── app/
│   ├── .dockerignore
│   ├── Dockerfile
│   ├── package.json
│   ├── src/
│   │   └── server.js
│   └── test/
│       └── server.test.js
├── k8s/
│   └── base/
│       ├── configmap.yaml
│       ├── deployment.yaml
│       ├── external-secret.yaml
│       ├── hpa.yaml
│       ├── ingress.yaml
│       ├── kustomization.yaml
│       ├── namespace.yaml
│       ├── network-policy.yaml
│       ├── pdb.yaml
│       ├── service.yaml
│       └── serviceaccount.yaml
├── observability/
│   ├── cloudwatch/
│   │   └── fluent-bit-values.yaml
│   └── prometheus-grafana/
│       ├── grafana-dashboard.json
│       ├── prometheus-rules.yaml
│       ├── servicemonitor.yaml
│       └── values-kube-prometheus-stack.yaml
├── terraform/
│   ├── cloudwatch.tf
│   ├── eks.tf
│   ├── outputs.tf
│   ├── security_iam.tf
│   ├── variables.tf
│   ├── versions.tf
│   └── vpc.tf
├── .gitignore
└── README.md

3. Deployment Flow

 Phase A: Infrastructure Provisioning (Terraform)
1. A pull request modifying `terraform/` triggers `.github/workflows/terraform.yml`, running `terraform fmt -check`, `terraform validate`, `tfsec`, and generating a `terraform plan`.
2. Merging to `main` applies the infrastructure in dependency order:
   - Networking (`vpc.tf`): 3-AZ VPC with public subnets (ALB + NAT Gateways) and private subnets (EKS nodes).
   - Security & Registry (`security_iam.tf`):Customer-managed KMS key, immutable ECR repository, Secrets Manager secret, GitHub OIDC provider, and least-privilege IRSA roles.
   -  Compute (`eks.tf`): EKS cluster with KMS envelope encryption for Kubernetes Secrets, control-plane audit logs, and a managed node group in private subnets.
   - Logging (`cloudwatch.tf`):   Encrypted CloudWatch Log Groups with 30-day retention and error-rate metric alarms.

Phase B: Platform Add-ons (One-Time Cluster Bootstrap)
Install the three cluster controllers backed by the IRSA roles Terraform outputs:
1. AWS Load Balancer Controller (provisions ALBs from Kubernetes `Ingress` objects).
2. External Secrets Operator (syncs AWS Secrets Manager into native Kubernetes `Secret` objects).
3. kube-prometheus-stack & AWS for Fluent Bit   (using the values files in `observability/`).

Phase C: Application CI/CD (GitHub Actions)
1. Parallel Shift-Left Gates (`unit-test-and-lint` & `trivy-repo-scan`):   Runs Node.js unit tests, lints the Dockerfile (`hadolint`), validates Kustomize-rendered Kubernetes manifests (`kubeconform`), and scans dependencies, hardcoded secrets, and IaC configs via Trivy filesystem scan (`trivy fs`).
2. Build & Container Vulnerability Scan (`build-and-image-scan`):   Builds a multi-stage Alpine container image, fails the build if Trivy detects `HIGH` or `CRITICAL` OS/library CVEs (`trivy image`), authenticates to AWS via OIDC, and pushes `payments-api-prod:sha-<commit>` to ECR.
3. Zero-Downtime Rollout (`deploy-eks`): Runs on `main` behind a GitHub `production` environment approval gate. Updates the Deployment image via Kustomize and blocks on `kubectl rollout status` (rolling back automatically via `kubectl rollout undo` if readiness probes fail).

---

4. Resources already created on AWS

- Remote State Bootstrap: An S3 bucket (`payments-api-terraform-state`) with versioning enabled already exists for Terraform state; Terraform 1.15+ native S3 state locking (`use_lockfile = true`) avoids needing a separate DynamoDB table.
-   TLS Certificate:   An ACM certificate already exists in `us-east-1` and its ARN is referenced in `k8s/base/ingress.yaml`.
- Single-Region Baseline: The cluster spans 3 Availability Zones (`us-east-1a/b/c`) for intra-region high availability; multi-region active-active failover is out of scope for this assessment.
- Stateless CI Pipeline: Trivy runs self-contained inside GitHub Actions runners so any fork can execute all security gates without external server dependencies.

---

 5. Security Considerations

| Layer | Control Implemented | Why It Matters |
| :--- | :--- | :--- |
| CI/CD Authentication | GitHub OIDC (`sts:AssumeRoleWithWebIdentity`) scoped to `repo:<org>/<repo>:ref:refs/heads/main` | Eliminates long-lived `AWS_ACCESS_KEY_ID` secrets in GitHub. |
| Pod IAM Permissions | IRSA (IAM Roles for Service Accounts) per workload | Pods only inherit permissions bound to their specific Kubernetes `ServiceAccount`, never the underlying EC2 node role. |
| Secrets Management | AWS Secrets Manager + External Secrets Operator (`ExternalSecret`) | Secrets never touch Git; KMS encrypts them at rest, and rotation updates K8s Secrets automatically. |
| Container Runtime | Multi-stage Alpine build, `runAsNonRoot: true` (`UID 1000`), `readOnlyRootFilesystem: true`, `drop: ["ALL"]` | Prevents privilege escalation and blocks attackers from writing binaries inside a compromised container. |
| Network Isolation | Private subnets for worker nodes + Kubernetes `NetworkPolicy` (default deny) | Worker nodes have no public IPs; pods only accept traffic from the ALB on port `3000` and Prometheus on `/metrics`. |
| Supply Chain & Repo | Dual Trivy gates (`fs` + `image`), immutable ECR tags, `CODEOWNERS`, branch protection | Prevents tag overwriting (`:latest` drift) and blocks unreviewed merges, leaked secrets, or critical CVEs from reaching production. |

---

 6. Monitoring & Logging Strategy

- Four Golden Signals (Prometheus + Grafana):
  - The app exposes `/metrics` using `prom-client` (default Node.js event-loop/memory metrics plus `http_requests_total` and `http_request_duration_seconds` histograms).
  - Prometheus scrapes pods every 15s via `ServiceMonitor` and evaluates `PrometheusRule` alerts for 5xx error rate (>5%), P95 latency (>500ms), pod crash loops, and memory saturation (>85%).
  - Alertmanager routes critical alerts to Slack.
- Centralized Structured Logging (Fluent Bit + CloudWatch):
  - The app writes single-line JSON logs to `stdout` (`timestamp`, `level`, `msg`, `requestId`, `statusCode`, `durationMs`).
  - Fluent Bit runs as a DaemonSet, enriches logs with Kubernetes pod/namespace metadata, and ships them to `/aws/eks/payments-api-prod/application` (30-day retention, KMS encrypted).
  - Keeping logs in CloudWatch decouples log retention from cluster health—logs remain searchable even if EKS nodes terminate.

---

 7. Operational Approach

- Scaling: Horizontal Pod Autoscaler (`k8s/base/hpa.yaml`) scales pods between 3 and 10 replicas at 70% CPU or 80% memory utilization. EKS Managed Node Group scales worker nodes between 2 and 6 instances.
- Zero-Downtime Maintenance: Rolling updates use `maxUnavailable: 0, maxSurge: 1` alongside a `PodDisruptionBudget` (`minAvailable: 2`), ensuring at least two healthy replicas remain online during node upgrades or drains.
- Rollbacks: Failed deployments automatically roll back via `kubectl rollout undo` in CI/CD. Because ECR enforces immutable `sha-<commit>` tags, rolling back to any prior release is deterministic.
- Incident Triage Workflow:
  1. Alert fires in Alertmanager (`PaymentsApiHighErrorRate` or `PaymentsApiHighLatencyP95`).
  2. On-call engineer opens the Grafana Payments API — Golden Signals dashboard to isolate whether the spike correlates with traffic, memory pressure, or a recent deployment SHA.
  3. Engineer queries CloudWatch Logs Insights (`fields @timestamp, level, msg, requestId | filter level = "error"`) to inspect error logs, or triggers an immediate rollback if tied to a bad release.
