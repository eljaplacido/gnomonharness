FROM buildpack-deps:bookworm

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    cmake \
    make \
    g++ \
    libboost-all-dev \
    libtbb-dev \
    python3 \
    python3-pip \
    python3-pytest \
    openjdk-17-jdk-headless \
    ca-certificates-java \
    unzip \
    xz-utils \
    git \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Go (ARM64/AMD64 aware)
RUN ARCH=$(uname -m) && \
    if [ "$ARCH" = "x86_64" ]; then GOARCH="amd64"; else GOARCH="arm64"; fi && \
    curl -fsSL "https://go.dev/dl/go1.23.6.linux-${GOARCH}.tar.gz" | tar -C /usr/local -xzf -
ENV PATH="/usr/local/go/bin:${PATH}"

# Rust stable + pre-warmed Polyglot crates (anyhow, rand, time)
RUN curl -fsSL https://sh.rustup.rs | sh -s -- -y --default-toolchain stable --profile minimal
ENV PATH="/root/.cargo/bin:${PATH}"
RUN mkdir -p /tmp/rwarm/src && echo 'pub fn x() {}' > /tmp/rwarm/src/lib.rs && \
    printf '[package]\nname = "rwarm"\nversion = "0.1.0"\nedition = "2021"\n[dependencies]\nanyhow = "1.0"\nrand = "0.8"\ntime = "0.3"\n' > /tmp/rwarm/Cargo.toml && \
    (cd /tmp/rwarm && cargo fetch && cargo build) && rm -rf /tmp/rwarm

# Node 22 + pre-installed Exercism JS Jest/Babel stack
RUN ARCH=$(uname -m) && \
    if [ "$ARCH" = "x86_64" ]; then NARCH="x64"; else NARCH="arm64"; fi && \
    curl -fsSL "https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-${NARCH}.tar.xz" | tar -C /usr/local --strip-components=1 -xJ && \
    mkdir -p /npm-install && cd /npm-install && npm init -y && \
    npm install --no-audit --no-fund \
      jest@29.7.0 \
      @babel/core@7.25.2 \
      @exercism/babel-preset-javascript@0.2.1 \
      @exercism/eslint-config-javascript@0.6.0 \
      @types/jest@29.5.12 \
      @types/node@20.12.12 \
      babel-jest@29.6.4 \
      core-js@3.37.1 \
      eslint@8.49.0

# Pre-warm Gradle 8.7 + all 4 Java deps used across the 47 Java Polyglot tasks
ENV GRADLE_USER_HOME=/opt/gradle-cache
RUN mkdir -p /opt/gradle-cache /tmp/jwarm/src/test/java && \
    curl -fsSL -o /tmp/gradle-8.7-bin.zip https://services.gradle.org/distributions/gradle-8.7-bin.zip && \
    unzip -q /tmp/gradle-8.7-bin.zip -d /opt && rm /tmp/gradle-8.7-bin.zip && \
    printf 'plugins { id "java" }\nrepositories { mavenCentral() }\ndependencies {\n  implementation "io.reactivex.rxjava2:rxjava:2.2.12"\n  implementation "org.json:json:20190722"\n  testImplementation platform("org.junit:junit-bom:5.10.0")\n  testImplementation "org.junit.jupiter:junit-jupiter"\n  testImplementation "org.assertj:assertj-core:3.25.1"\n}\ntest { useJUnitPlatform() }\n' > /tmp/jwarm/build.gradle && \
    printf 'import org.junit.jupiter.api.Test;\nclass T { @Test void ok() {} }\n' > /tmp/jwarm/src/test/java/T.java && \
    /opt/gradle-8.7/bin/gradle --project-dir /tmp/jwarm --no-daemon test && \
    rm -rf /tmp/jwarm
ENV PATH="/opt/gradle-8.7/bin:${PATH}"

WORKDIR /workspace
