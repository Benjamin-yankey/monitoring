#!/bin/bash
set -e
exec > >(tee /var/log/jenkins-setup.log)
exec 2>&1

echo "Starting Jenkins Docker setup at $(date)"

# Install Docker
sudo yum update -y
sudo yum install -y docker git
sudo systemctl start docker
sudo systemctl enable docker
sudo usermod -a -G docker ec2-user

# Create Docker network
sudo docker network create jenkins || true

# Run Docker-in-Docker container
sudo docker run --name jenkins-docker --rm --detach \
  --privileged --network jenkins --network-alias docker \
  --env DOCKER_TLS_CERTDIR=/certs \
  --volume jenkins-docker-certs:/certs/client \
  --volume jenkins-data:/var/jenkins_home \
  --publish 2376:2376 \
  docker:dind --storage-driver overlay2

# Create volumes to ensure they exist
sudo docker volume create jenkins-data || true
sudo docker volume create jenkins-docker-certs || true

# Stop and remove old Jenkins container if exists
echo "Stopping old Jenkins container..."
sudo docker stop jenkins || true
sudo docker rm jenkins || true

# Build custom Jenkins image with Docker CLI
echo "Building custom Jenkins image with Docker CLI..."
sudo docker build -t jenkins-with-docker - <<'EOF'
FROM jenkins/jenkins:2.541.2-jdk21
USER root

# Install Docker CLI, Git, and Node.js
RUN apt-get update && \
    apt-get install -y docker.io git ca-certificates curl gnupg lsb-release && \
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && \
    apt-get install -y nodejs && \
    apt-get clean && \
    rm -rf /var/lib/apt/lists/*

# Ensure cache directory exists with proper permissions
RUN mkdir -p /var/jenkins_home/caches && \
    chown jenkins:jenkins /var/jenkins_home/caches

# Install Jenkins plugins
RUN jenkins-plugin-cli --plugins \
    git \
    workflow-aggregator \
    docker-workflow \
    docker-plugin \
    nodejs \
    credentials-binding \
    pipeline-stage-view \
    blueocean \
    configuration-as-code

USER jenkins
EOF

# Run Jenkins container with custom image
echo "Starting Jenkins container..."
sudo docker run --name jenkins --restart=on-failure --detach \
  --network jenkins \
  --env DOCKER_HOST=tcp://docker:2376 \
  --env DOCKER_CERT_PATH=/certs/client \
  --env DOCKER_TLS_VERIFY=1 \
  --publish 8080:8080 \
  --publish 50000:50000 \
  --volume jenkins-data:/var/jenkins_home \
  --volume jenkins-docker-certs:/certs/client:ro \
  jenkins-with-docker

# Wait for Jenkins to start
echo "Waiting for Jenkins to start..."
for i in $(seq 1 30); do
  if curl -s http://localhost:8080 > /dev/null; then
    echo "Jenkins is up!"
    break
  fi
  echo "Attempt $i/30 - waiting 10s..."
  sleep 10
done

# Print initial admin password
echo "Waiting for initial admin password to be generated..."
sleep 30
echo "==================== JENKINS ADMIN PASSWORD ===================="
sudo docker exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword || echo "Password not yet available - check manually later"
echo "================================================================"

echo "==================== SETUP SUMMARY ===================="
echo "Jenkins running in Docker with Docker CLI installed"
echo "Docker version: $(docker --version)"
echo "======================================================="
echo "Jenkins setup completed at $(date)"

PUBLIC_IP=$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4)
echo "Jenkins accessible at: http://$PUBLIC_IP:8080"
echo ""
echo "Get initial admin password:"
echo "  sudo docker exec jenkins cat /var/jenkins_home/secrets/initialAdminPassword"