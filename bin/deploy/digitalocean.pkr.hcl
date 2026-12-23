# Builds the DigitalOcean Marketplace 1-Click image: Ubuntu 24.04 with Docker, and bin/install.sh on a Droplet's first boot,
# so every Droplet generates its own PocketBase password. Creates a billed build Droplet and leaves a snapshot.
#
#   export DIGITALOCEAN_TOKEN=...
#   packer init bin/deploy/digitalocean.pkr.hcl
#   packer build bin/deploy/digitalocean.pkr.hcl
#
# The cleanup and image check are DigitalOcean's own: https://github.com/digitalocean/marketplace-partners
packer {
  required_plugins {
    digitalocean = {
      version = ">= 1.0.4"
      source  = "github.com/digitalocean/digitalocean"
    }
  }
}

variable "do_token" {
  type      = string
  default   = env("DIGITALOCEAN_TOKEN")
  sensitive = true
}

# The smallest disk, so that every Droplet size can use the image.
source "digitalocean" "codeotter" {
  api_token     = var.do_token
  image         = "ubuntu-24-04-x64"
  region        = "nyc3"
  size          = "s-1vcpu-1gb"
  ssh_username  = "root"
  snapshot_name = "codeotter-24-04-${formatdate("YYYYMMDDhhmm", timestamp())}"
}

build {
  sources = ["source.digitalocean.codeotter"]

  provisioner "shell" {
    inline = ["cloud-init status --wait"]
  }

  provisioner "file" {
    destination = "/var/lib/cloud/scripts/per-instance/001_onboot"
    content     = <<-EOF
      #!/bin/bash
      set -euo pipefail
      ref=v0.15.0
      script="$(mktemp)"
      curl -fsSL "https://raw.githubusercontent.com/dharmeshgurnani/CodeOtter/$ref/bin/install.sh" -o "$script"
      echo "a213abe230578c007df902fdc09b30af88de97d6ffb26c8f99cd3fe609184249  $script" | sha256sum -c -
      CODEOTTER_REF="$ref" bash "$script"
      rm -f "$script"
    EOF
  }

  provisioner "file" {
    destination = "/etc/update-motd.d/99-one-click"
    content     = <<-EOF
      #!/bin/sh
      cat <<MOTD
      CodeOtter: $(grep '^APP_URL=' /opt/codeotter/.env 2>/dev/null | cut -d= -f2- || true)
      The first account to sign in becomes the owner.
      First boot log: /var/log/cloud-init-output.log

      HTTPS: point a DNS A record at this Droplet, set these in /opt/codeotter/.env,
      then run: cd /opt/codeotter && docker compose up -d
        APP_URL=https://review.example.com
        CODEOTTER_DOMAIN=review.example.com
        COMPOSE_FILE=docker-compose.yml:autoupdate.yml:caddy.yml

      Docs: https://docs.codeotter.io/docs/docker-quickstart
      MOTD
    EOF
  }

  provisioner "shell" {
    environment_vars = ["DEBIAN_FRONTEND=noninteractive", "LC_ALL=C"]
    inline = [
      "set -e",
      "chmod +x /var/lib/cloud/scripts/per-instance/001_onboot /etc/update-motd.d/99-one-click",
      "apt-get -qqy update",
      "apt-get -qqy -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold full-upgrade",
      "curl -fsSL -o /root/get-docker.sh https://raw.githubusercontent.com/docker/docker-install/8ad27bd3ac871feabe62f1d926c4067800c1732f/install.sh",
      "echo '77f623a9f23857ebc45a50e37696fc406e3a60bda4ef17399444f792ecf8895d  /root/get-docker.sh' | sha256sum -c -",
      "sh /root/get-docker.sh && rm /root/get-docker.sh",
      "ufw limit ssh && ufw allow http && ufw allow https && ufw allow 4747/tcp && ufw --force enable",
      "mkdir -p /root/do && cd /root/do",
      "curl -fsSL --remote-name-all https://raw.githubusercontent.com/digitalocean/marketplace-partners/fb9f872e7ade13b530da5ef2b7a3e7938c0f3774/scripts/{90-cleanup,99-img-check}.sh",
      "echo '5e2fe7ce30892a26ed2731238d9f26c40ae8b1084b070ce095f3b99ab1a2cc81  90-cleanup.sh' | sha256sum -c -",
      "echo '91ff2b1880439c97ccdc49554c5ed8901b89ef250c8ac5fffe52811c68abac49  99-img-check.sh' | sha256sum -c -",
      "bash 90-cleanup.sh",
      "bash 99-img-check.sh",
      "rm -r /root/do",
    ]
  }
}
