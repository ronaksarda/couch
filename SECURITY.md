# Security

Stick can operate your PC, so security problems matter here.

**Found one?** Do not post the details in public. Open an issue that says only "security problem, please contact me", and we agree on a private way to share it.

What we want to hear about: a web page, message or file that makes him do something the user did not ask for, a way around the Yes tap, a key or private text that ends up in a log or online, and anything in the watch remote that works without the token.

**Known limits**

- The rules in `electron/policy.ts` stop the obvious bad actions. They are not a sandbox. With Full control on, a cunning web page or message could still trick him.
- He runs with your normal user rights, so he can reach every file you can.
- The watch remote uses plain HTTP on port 8787. Use it only on a home network you trust. It is off by default.
- The installer is not signed yet, so Windows shows a warning.
