// mail.draft: the finished mail opens in the user's own mail page with everything filled in. One page load instead of a dozen
// clicks, so there is nothing to misclick. The user reads it and presses Send.
import { shell } from 'electron';
import { mailOf } from '../people';
import type { Tool } from './rt';

export function draftUrl(a: { to?: string; subject: string; body: string }, outlook: boolean): string {
  const u = new URL(outlook ? 'https://outlook.live.com/mail/0/deeplink/compose' : 'https://mail.google.com/mail/?view=cm&fs=1');
  if (a.to) u.searchParams.set('to', a.to);
  u.searchParams.set(outlook ? 'subject' : 'su', a.subject);
  u.searchParams.set('body', a.body);
  return u.href.replace(/\+/g, '%20'); // some mail pages show a plus sign for every space
}

export const mailTools: Record<string, Tool<any>> = {
  'mail.draft': {
    async run(a: { to?: string; subject: string; body: string }, ctx) {
      const to = a.to ? mailOf(a.to) : null;
      await shell.openExternal(draftUrl({ to: to ?? undefined, subject: a.subject, body: a.body }, /\boutlook\b/i.test(ctx.userText)));
      return { say: to ? 'Your mail is ready. Check it and press Send.' : `Your mail is ready. ${a.to ? `I don't have an address for ${a.to}, so fill` : 'Fill'} in who it goes to, then press Send.` };
    },
  },
};
