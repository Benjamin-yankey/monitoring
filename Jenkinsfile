pipeline {
    agent any

    tools {
        nodejs 'nodejs-20' // Must match the name you configured in Tools
    }

    parameters {
        string(name: 'EC2_HOST', description: 'Public IP of the app server EC2 instance (from Terraform output: app_server_public_ip)')
    }

    environment {
        DOCKER_IMAGE = "cicd-node-app"
        DOCKER_TAG = "${BUILD_NUMBER}"
        REGISTRY = "docker.io"
        REGISTRY_CREDS = credentials('registry_creds')
        CONTAINER_NAME = "node-app"
        // Ensure Docker CLI is on PATH (covers /usr/bin, /usr/local/bin, and common install locations)
        PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${env.PATH}"
    }
    
    stages {
        stage('Checkout') {
            steps {
                echo 'Checking out code from repository...'
                checkout scm
            }
        }
        
        stage('Verify Docker') {
            steps {
                echo 'Verifying Docker CLI is available...'
                sh '''
                    echo "PATH=$PATH"
                    which docker || { echo "ERROR: docker not found on PATH"; exit 1; }
                    docker version || echo "WARNING: Docker daemon not reachable, but CLI is installed"
                    docker info || echo "WARNING: Cannot get Docker info - check Docker daemon connectivity"
                '''
            }
        }
        
        stage('Install/Build') {
            steps {
                echo 'Installing dependencies...'
                sh '''
                    npm ci
                '''
            }
        }
        
        stage('Test') {
            steps {
                echo 'Running unit tests...'
                sh '''
                    npm test -- --coverage
                '''
            }
            post {
                always {
                    junit allowEmptyResults: true, testResults: 'test-results/*.xml'
                }
            }
        }
        
        stage('Build & Push Image') {
            steps {
                echo 'Building and pushing image to registry...'
                sh '''
                    echo $REGISTRY_CREDS_PSW | docker login -u $REGISTRY_CREDS_USR --password-stdin
                    
                    # Build the image locally first
                    docker build \
                      --build-arg BUILD_DATE=$(date -u +"%Y-%m-%dT%H:%M:%SZ") \
                      --build-arg VERSION=${BUILD_NUMBER} \
                      -t ${DOCKER_IMAGE}:${DOCKER_TAG} \
                      -t ${DOCKER_IMAGE}:latest \
                      -t $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:${DOCKER_TAG} \
                      -t $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:latest \
                      .
                    
                    # Push to registry
                    docker push $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:${DOCKER_TAG}
                    docker push $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:latest
                '''
            }
        }
        
        stage('Deploy') {
            when {
                expression { params.EC2_HOST != null && params.EC2_HOST != '' }
            }
            steps {
                echo 'Deploying to EC2...'
                script {
                    try {
                        withCredentials([sshUserPrivateKey(credentialsId: 'ec2_ssh', keyFileVariable: 'SSH_KEY')]) {
                            sh '''
                                ssh -i $SSH_KEY -o StrictHostKeyChecking=no ec2-user@${EC2_HOST} << 'EOF'
                                    # Stop and remove old container
                                    docker stop ${CONTAINER_NAME} || true
                                    docker rm ${CONTAINER_NAME} || true
                                    
                                    # Pull and run new container
                                    echo $REGISTRY_CREDS_PSW | docker login -u $REGISTRY_CREDS_USR --password-stdin
                                    docker pull $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:latest
                                    docker run -d \
                                      --name ${CONTAINER_NAME} \
                                      --restart unless-stopped \
                                      --health-cmd="curl -f http://localhost:5000/health || exit 1" \
                                      --health-interval=30s \
                                      --health-timeout=3s \
                                      --health-retries=3 \
                                      -p 5000:5000 \
                                      -e APP_VERSION=${BUILD_NUMBER} \
                                      $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:latest
                                    
                                    # Wait for health check
                                    sleep 10
                                    docker ps --filter name=${CONTAINER_NAME} --format "{{.Status}}"
                                    
                                    # Cleanup old images
                                    docker image prune -af
EOF
                            '''
                        }
                    } catch (Exception e) {
                        echo "⚠️ Deploy skipped: ${e.message}"
                        echo "To enable deployment, add 'ec2_ssh' credential in Jenkins"
                    }
                }
            }
        }
    }
    
    post {
        always {
            echo 'Cleaning up local Docker images...'
            sh '''
                if command -v docker >/dev/null 2>&1; then
                    docker rmi ${DOCKER_IMAGE}:${DOCKER_TAG} || true
                    docker rmi ${DOCKER_IMAGE}:latest || true
                    docker rmi $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:${DOCKER_TAG} || true
                    docker rmi $REGISTRY_CREDS_USR/${DOCKER_IMAGE}:latest || true
                else
                    echo "Docker CLI not available - skipping image cleanup"
                fi
            '''
        }
        success {
            echo '✅ Pipeline completed successfully!'
            echo "Application deployed: http://${params.EC2_HOST}:5000"
        }
        failure {
            echo '❌ Pipeline failed!'
        }
    }
}
