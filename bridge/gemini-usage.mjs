import {createRequire} from 'node:module';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const cliDirectory = process.argv[2];
if (!cliDirectory) process.exit(1);

try {
  const requireFromCli = createRequire(join(cliDirectory, 'package.json'));
  const core = await import(pathToFileURL(requireFromCli.resolve('@google/gemini-cli-core')));
  const client = await core.getOauthClient(core.AuthType.LOGIN_WITH_GOOGLE, {
    getProxy: () => undefined,
    isBrowserLaunchSuppressed: () => true,
    isInteractive: () => false,
    getNoBrowser: () => true,
    isNoBrowser: () => true,
  });
  const server = new core.CodeAssistServer(client);
  const configured = process.env.GOOGLE_CLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT_ID;
  const account = await server.loadCodeAssist({
    cloudaicompanionProject: configured,
    metadata: {ideType: 'IDE_UNSPECIFIED', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI', duetProject: configured},
  });
  const project = account.cloudaicompanionProject || (account.currentTier ? configured : undefined);
  if (typeof project !== 'string' || !project) process.exit(1);

  const quota = await server.retrieveUserQuota({project});
  const buckets = (quota.buckets || []).filter(bucket =>
    /^gemini-[a-z0-9.-]+$/i.test(bucket.modelId) &&
    Number.isFinite(bucket.remainingFraction) && bucket.remainingFraction >= 0 && bucket.remainingFraction <= 1);
  const select = pattern => buckets.filter(bucket => pattern.test(bucket.modelId))
    .sort((a, b) => a.remainingFraction - b.remainingFraction)[0];
  const rows = [['plan', select(/-pro(?:-|$)/) || buckets[0]], ['flash', select(/-flash(?:-|$)/)]]
    .filter(([, bucket]) => bucket)
    .map(([scope, bucket]) => {
      const reset = Date.parse(bucket.resetTime);
      return {provider: 'gemini', scope, used_percent: (1 - bucket.remainingFraction) * 100,
        resets_at: Number.isFinite(reset) ? Math.floor(reset / 1000) : null,
        observed_at: new Date().toISOString(), source: 'Gemini CLI · ' + bucket.modelId};
    });
  process.stdout.write(JSON.stringify({usage: rows}) + '\n');
} catch {
  process.exitCode = 1;
}
