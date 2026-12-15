### Host

- The host answers `/healthz` and `/v1/suite` only when the request's Host is an IP address, `localhost`, the name it
  listens on or this computer's own name (403 otherwise), and opens `/v1/e2ee` from a browser page only for the
  desktop app, a loopback page or the Doriterm web app.
