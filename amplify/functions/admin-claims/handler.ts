import type { PreTokenGenerationTriggerHandler } from 'aws-lambda';
import {
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { env } from '$amplify/env/admin-claims';
import { ADMIN_GROUP, isAdminEmail, parseAdminEmails } from '../shared/admins';

const admins = parseAdminEmails(env.ADMIN_EMAILS);
const cognito = new CognitoIdentityProviderClient();

/**
 * Keeps membership of the real "admins" Cognito group in step with the ADMIN_EMAILS secret.
 *
 * Why a real group: this trigger runs as event version 1, which can only change claims in the
 * ID token. AppSync and the app read the access token, which carries a user's real groups.
 * So the group is changed here, and also overridden in this ID token right away. The access
 * token picks it up from the next sign-in or token refresh (within an hour).
 */
export const handler: PreTokenGenerationTriggerHandler = async (event) => {
  const attrs = event.request.userAttributes;
  // Only a verified address counts, so nobody can claim an admin's email without owning it.
  const shouldBeAdmin = attrs.email_verified === 'true' && isAdminEmail(attrs.email, admins);
  const groups = new Set(event.request.groupConfiguration?.groupsToOverride ?? []);
  const isAdmin = groups.has(ADMIN_GROUP);
  // One line per sign-in or refresh, to explain who did or didn't get admin. No addresses are logged.
  console.log(
    JSON.stringify({
      trigger: event.triggerSource,
      adminListSize: admins.length,
      emailVerified: attrs.email_verified,
      onList: isAdminEmail(attrs.email, admins),
      inGroup: isAdmin,
      action: shouldBeAdmin === isAdmin ? 'none' : shouldBeAdmin ? 'add' : 'remove',
    }),
  );
  if (shouldBeAdmin === isAdmin) return event;

  const target = { UserPoolId: event.userPoolId, Username: event.userName, GroupName: ADMIN_GROUP };
  try {
    await cognito.send(shouldBeAdmin ? new AdminAddUserToGroupCommand(target) : new AdminRemoveUserFromGroupCommand(target));
  } catch (e) {
    // Never block sign-in over this; the next sign-in tries again.
    console.error('admin group update failed', e);
  }
  if (shouldBeAdmin) groups.add(ADMIN_GROUP);
  else groups.delete(ADMIN_GROUP);
  event.response = {
    claimsOverrideDetails: {
      ...event.response?.claimsOverrideDetails,
      groupOverrideDetails: { groupsToOverride: [...groups] },
    },
  };
  return event;
};
