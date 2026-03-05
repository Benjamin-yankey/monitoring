resource "aws_iam_role" "jenkins_v2" {
  name = "${var.project_name}-${var.environment}-jenkins-role-v2"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action = "sts:AssumeRole"
      Effect = "Allow"
      Principal = {
        Service = "ec2.amazonaws.com"
      }
    }]
  })

  tags = {
    Name = "${var.project_name}-${var.environment}-jenkins-role-v2"
  }
}

resource "aws_iam_role_policy" "jenkins_secrets_v2" {
  name = "${var.project_name}-${var.environment}-jenkins-secrets-policy-v2"
  role = aws_iam_role.jenkins_v2.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = [
        "secretsmanager:GetSecretValue",
        "secretsmanager:DescribeSecret"
      ]
      Resource = var.secret_arn
    }]
  })
}

resource "aws_iam_instance_profile" "jenkins_v2" {
  name = "${var.project_name}-${var.environment}-jenkins-profile-v2"
  role = aws_iam_role.jenkins_v2.name

  tags = {
    Name = "${var.project_name}-${var.environment}-jenkins-profile-v2"
  }
}
