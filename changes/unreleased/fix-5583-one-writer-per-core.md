### Machine mesh

- Two hosts running on one computer no longer keep rewriting each other's status, and the app reads a remote machine's status again only when that one changes, which stops the constant network traffic and slow commands. (#5583)
