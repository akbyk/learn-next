---
tags: [docker, devops]
---

# Docker Volumes

A container's writable layer disappears with the container. Volumes keep data outside it, managed by Docker under `/var/lib/docker/volumes`.

- `docker volume create pgdata`, then `-v pgdata:/var/lib/postgresql/data`
- Survive `docker rm`, removed with `docker volume rm` or `prune`
- Faster than the writable layer because they skip the overlay filesystem

Used this for the Postgres container in the course project.
