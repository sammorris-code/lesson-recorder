# Lesson Recorder

Paste a Code.org lesson link and the code to type; get back an MP4 with a visible cursor and human-paced typing.

## Run it on your server
1. Push this folder to a GitHub repo. The "Build image" workflow publishes `ghcr.io/<you>/<repo>:latest` (amd64 + arm64).
   In GitHub: Packages > the image > make it public, or `docker login ghcr.io` on the server with a token that has `read:packages`.
2. On the server: copy `docker-compose.yml` and `.env.example` (as `.env`), fill in the demo teacher account, and set the image name in the compose file.
3. `docker compose up -d`, then open `http://<server>:8080`.

## Settings
- `CODE_ORG_EMAIL`, `CODE_ORG_PASSWORD`: demo teacher account (email/password login, not Google).
- `ALLOWED_HOSTS` (default `studio.code.org,levelbuilder-studio.code.org`): pages the tool may open.
- `S3_BUCKET` / `S3_PREFIX` (optional): upload MP4s to S3 and return a presigned link; otherwise they're served from the container and disappear on restart.
- Put it behind your own login or a private network: anyone who can reach it can use the demo account.

One recording runs at a time per container. Plan on ~2 GB RAM.
