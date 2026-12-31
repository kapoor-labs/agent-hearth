# Use Hearth from your phone or another computer

Hearth listens only on the computer it runs on, and only the browser it opened can use it. To reach it from somewhere else, send an https address to it.

Anyone who gets in can run commands on your computer, so put a sign-in in front of the address. For example, use Cloudflare Tunnel with Cloudflare Access:

1. Send your address to `http://localhost:4177` and add the sign-in.
2. In Hearth, open **Settings** and enter the address under **Web address**. Save.
3. Run `npx agent-hearth` in a terminal. It prints a private link for that address. Open it once on each device.

Treat the private link like a password. Without it, Hearth answers that the browser hasn't been let in yet.

If you see "Open Hearth at its own address", the address in **Settings** doesn't match the one you opened.
