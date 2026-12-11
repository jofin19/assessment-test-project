output "eks_cluster_name" {
  value = aws_eks_cluster.main.name
}

output "eks_cluster_endpoint" {
  value = aws_eks_cluster.main.endpoint
}

output "ecr_repository_url" {
  value = aws_ecr_repository.app.repository_url
}

output "github_deploy_role_arn" {
  value = aws_iam_role.github_actions.arn
}

output "eso_irsa_role_arn" {
  value = aws_iam_role.external_secrets.arn
}

output "fluentbit_irsa_role_arn" {
  value = aws_iam_role.fluent_bit.arn
}

output "cloudwatch_log_group" {
  value = aws_cloudwatch_log_group.app.name
}
