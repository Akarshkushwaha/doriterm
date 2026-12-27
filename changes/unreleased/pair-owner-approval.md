### Before you update

- A new device that connects with `doriface-host pair` now needs its owner's approval. The command stays open and asks for
  the six digits the device shows. Update the app on the device first: an older one is told to update and can use the
  same link afterwards. The app's QR code and link last two minutes and connect the first
  device without a question; from the second one on, type the six digits it shows in the same dialog.
- If your `doriface-host` runs by itself, update the app and the host together. If the app says "This computer's host did
  not start" right after such an update, update the app.
- A machine or browser that joins your mesh is let in the same way: type the six digits it shows, in the terminal of
  `mesh pair` or in the app, then confirm on the joining side once this one says approved. The inviting side no longer shows
  digits to compare.
- The one-line command and **Add this computer** let the first computer in without a question, for two minutes. Once a device
  or another computer is connected, the new one shows six digits, in the terminal that runs the line or in its app: type
  them where you opened the invite.
- A device or computer that came in without a question is marked in the apps, with a button that disconnects it.
- For an assistant, the question also names what it asks for, and that `act` runs commands as you: with it, an assistant can
  do whatever you can do on this computer.
- `doriface-host pair --auto` and `doriface-host mesh pair --auto`, which connect without asking, no longer print
  their link. The host puts it in a private file (mode 0600) in its state dir, the command prints the file's path, and the
  host deletes the file once the link is used or expires. `pair --auto` is for a new
  host only: with a device or another machine connected, run `pair` in a terminal.
- The host does not start when a folder above its state folder may be written by everyone, or by a group with other people in
  it, and is not sticky (as `/tmp` is). The message names the folder and the `chmod` that closes it.
- **Connect a device**, Computer: Run this line in a terminal on the new computer itself.
- The setup tool's `invite` takes no `--out` any more and prints the path of that file. The agent skill's `mesh.invite()` and
  `mesh_invite` return its path too, never the link.
- `doriface-host` also writes who came in, with the time, the name and the key's fingerprint, to the log of your system, which a
  program of yours cannot delete from. `doriface-host mesh joins` compares it with this host's own record and names what is
  missing there. The system keeps its log only as long as its own settings say; on macOS only an administrator can read it.
- After a machine joined on an invite that asks nobody, the apps keep showing that it joined until you dismiss it.
