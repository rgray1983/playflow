# Development checkpoints and merges

PlayFlow is still in development. The default branch, `master`, stores accepted milestones. The configured testing branch is `release-foundation-private-host-access`.

## Current deployment arrangement

- `vercel.json` disables automatic Git deployments for `master`. A milestone merge saves accepted code without updating Vercel's production deployment.
- Preview branches remain enabled. Only the existing testing branch has the full branch-specific authentication, Square Sandbox and email configuration.
- Continue signed-in acceptance at https://playflow-git-release-foundation-private-host-access-gray-dev.vercel.app.
- Do not delete or rename the configured testing branch. Its name is used by Vercel settings, application links and integration callbacks.
- A new feature or checkpoint preview is a build check, not a replacement for the configured signed-in testing preview.
- Keep using the original Neon development database branch. Merging code does not require another database or a replay of migrations already applied there.
- No environment values or private callback URLs belong in this repository.

Vercel documents branch deployment control at https://vercel.com/docs/project-configuration/git-configuration.

## First baseline merge

The first checkpoint includes the accumulated app foundation and completed preview email acceptance. It uses a separate `checkpoint/app-foundation-email` branch so deletion of the PR branch cannot remove the configured testing branch.

1. Review the pull request into `master`, including its validation and deployment notes.
2. Wait for the Vercel checkpoint build to succeed.
3. Choose **Create a merge commit** and **Confirm merge**. Preserving ancestry makes subsequent feature and preview synchronization straightforward.
4. After the merge, sync the configured testing branch forward to the accepted `master` merge commit and verify its preview. Preserve its existing branch settings.
5. Start checklist item 2 on a new feature branch from the accepted `master`.

## Subsequent milestones

1. Start a feature branch from current `master`.
2. Implement the next checklist item and run appropriate tests, lint and build checks.
3. Move the configured testing branch forward to the candidate commit for owner acceptance at the existing preview URL. If histories have diverged, review and resolve the merge rather than force-resetting unrelated work.
4. Once acceptance passes, merge the feature pull request into `master` using a merge commit.
5. Sync the configured testing branch forward to the accepted merge commit.
6. Create the next feature branch from current `master`.

Feature branches do not automatically inherit the testing branch's Vercel secrets or callback configuration. Keep testing in the configured preview until a deliberate staging/production configuration change is made.

## Production launch

The pause on automatic `master` deployment is temporary. Launch checklist item 11 covers production environment values, permanent app links, authentication/OAuth trusted origins, signed payment/email callbacks, scheduled delivery and production acceptance. Re-enable automatic `master` deployment only when that setup is ready. The repository deployment setting does not prevent a separately initiated manual deployment.
