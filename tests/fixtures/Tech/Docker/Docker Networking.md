# Docker Networking

The default bridge network gives each container an IP, but name resolution only works on user-defined bridges.

`docker network create app` and then containers reach each other by name through Docker's embedded DNS at 127.0.0.11. Publishing a port adds a NAT rule on the host, so `-p 5432:5432` exposes it to every interface unless bound to 127.0.0.1.
