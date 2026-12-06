# OneBetter production domain

Target: `https://onebetterperformance.com`, with `www` supported too.
Keep the existing production Netlify project and its
`rip-city-training.netlify.app` address. Facility branding is unchanged.

## Cutover order

1. Deploy `codex/onebetter-domain` through the reviewed release workflow.
   Its exact hostname allowlist supports the old production address, the new
   apex domain, and `www`. Unknown hosts and previews continue using staging.
2. In **production** Supabase Authentication → URL Configuration, retain
   existing redirect URLs and add:
   - `https://onebetterperformance.com/set-password.html`
   - `https://www.onebetterperformance.com/set-password.html`
   Also inspect any configured confirmation/invite callback paths before
   changing the Site URL; authorize the exact callback paths actually used.
3. Buy/connect the domain to the existing **production** Netlify project.
   Buying through a project's domain management assigns it as primary by
   default, so deploy hostname support before purchasing there.
4. Verify DNS and HTTPS are ready; choose the apex domain as primary.
5. Set the production Supabase Site URL to `https://onebetterperformance.com`.
6. Verify login, password reset, owner routing, Rip City branding, and a
   facility registration/invite link. A new origin requires a new login.
7. Check both `www` and the old Netlify address, including a nested page with
   query parameters. Keep the old Netlify name assigned; do not rename it.
   If a canonical redirect is desired, configure and verify it separately,
   preserving paths and query strings. Do not assume the Netlify subdomain
   redirects automatically merely because the custom domain is primary.

No database migration or data transfer is required. Staging retains its
separate Netlify site and Supabase project. Custom facility domains are a
future feature; this allowlist does not authorize arbitrary customer domains.

## Recovery

If the new domain is not ready, use the retained old production address.
Restore Supabase's prior Site URL if auth emails need to return there.
Do not change database projects or weaken the hostname allowlist to resolve
DNS or certificate problems.

References:
- https://docs.netlify.com/manage/domains/configure-domains/register-and-buy-a-domain/
- https://supabase.com/docs/guides/auth/redirect-urls
