# Hello World Prompt Chains

Week 8: a prompt chain tool for the
[Hello World](https://github.com/Justaboringname/hello-world) caption app and
its [admin panel](https://github.com/Justaboringname/hello-world-admin).
Superadmins only. Work in progress.

It shares the main app's Supabase database and Google sign-in. Only users
whose `profiles.is_superadmin` is `true` get past the login page.
