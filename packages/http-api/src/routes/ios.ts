import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEFAULT_WDA_BUNDLE_ID, assertUdid, parseProvisioningProfile, profileProblem, wdaBundleIdFor, type ProvisioningProfile } from '@mobpilot/core-engine';
import type { ServerContext } from '../context';
import { HttpError, parse } from '../util';

const PATH = z.string().min(1).max(1000);
const ProfileBody = z.object({ path: PATH, udid: z.string().max(64).optional() }).strict();
const InstallBody = z.object({ udid: z.string().max(64), p12Path: PATH, profilePath: PATH, password: z.string().max(500).optional() }).strict();

/** What the Settings panel shows about a profile. The other team devices' UDIDs stay out of it. */
function summary(p: ProvisioningProfile) {
  return {
    name: p.name,
    teamName: p.teamName,
    teamId: p.teamId,
    appId: p.appId,
    expires: p.expires,
    development: p.development,
    deviceCount: p.devices.length,
    allDevices: p.allDevices,
  };
}

async function readProfile(path: string): Promise<ProvisioningProfile> {
  try {
    return parseProvisioningProfile(await readFile(path));
  } catch (e) {
    throw new HttpError(400, e instanceof Error && /provisioning profile/.test(e.message) ? e.message : 'This file could not be read as a provisioning profile.');
  }
}

/**
 * iPhone set-up: WebDriverAgent has to be signed for the team and installed once per iPhone. The
 * developer's certificate (.p12) and profile (.mobileprovision) are read where the user picked them and
 * never copied. The certificate password is used for this one request and never stored.
 */
export function registerIosRoutes(app: FastifyInstance, ctx: ServerContext): void {
  app.post('/api/v1/ios/profile', async (req) => {
    const body = parse(ProfileBody, req.body);
    const profile = await readProfile(ctx.checkHostPath(body.path, 'mobileprovision'));
    const udid = body.udid ? assertUdid(body.udid) : undefined;
    return {
      profile: summary(profile),
      bundleId: wdaBundleIdFor(profile, DEFAULT_WDA_BUNDLE_ID),
      includesDevice: udid ? profile.allDevices || profile.devices.some((d) => d.toLowerCase() === udid.toLowerCase()) : undefined,
      problem: udid ? profileProblem(profile, udid) : null,
    };
  });

  app.post('/api/v1/ios/wda/install', async (req) => {
    const body = parse(InstallBody, req.body);
    const udid = assertUdid(body.udid);
    const p12Path = ctx.checkHostPath(body.p12Path, 'p12');
    const profilePath = ctx.checkHostPath(body.profilePath, 'mobileprovision');
    const ios = ctx.engine.ios;
    if (!ios) throw new HttpError(503, 'iPhone support is not available in this MobPilot.');
    try {
      const r = await ios.installWda(udid, { p12Path, profilePath, password: body.password });
      await ctx.settings.update({ wdaBundleId: r.bundleId });
      return { bundleId: r.bundleId, profile: summary(r.profile) };
    } catch (e) {
      // A second guard: whatever failed, the password never goes back in the answer or into the log.
      if (body.password && e instanceof Error && e.message.includes(body.password)) e.message = e.message.split(body.password).join('…');
      throw e;
    }
  });
}
