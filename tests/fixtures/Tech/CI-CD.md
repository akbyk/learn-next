# CI/CD

Continuous integration: every push is built and tested. Continuous delivery: every green build could be released.

My GitHub Actions workflow runs lint, tests, then builds an image and pushes it to the registry. Caching node_modules by lockfile hash cut the run from 6 to 2 minutes.
