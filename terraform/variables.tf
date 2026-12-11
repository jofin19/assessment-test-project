variable "project_name" {
  description = "Project identifier used across all resources."
  type        = string
  default     = "payments-api"
}

variable "environment" {
  description = "Deployment environment."
  type        = string
  default     = "prod"
}

variable "aws_region" {
  description = "Target AWS region."
  type        = string
  default     = "us-east-1"
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC."
  type        = string
  default     = "10.0.0.0/16"
}

variable "kubernetes_version" {
  description = "Amazon EKS Kubernetes version."
  type        = string
  default     = "1.32"
}

variable "github_repo" {
  description = "GitHub repository (owner/repo) permitted to assume the CI/CD OIDC role."
  type        = string
  default     = "org/payments-api-platform"
}
