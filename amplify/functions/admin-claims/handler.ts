import type { PreTokenGenerationTriggerHandler } from 'aws-lambda';
import { env } from '$amplify/env/admin-claims';
import { ADMIN_GROUP, isAdminEmail, parseAdminEmails } from '../shared/admins';

const admins = parseAdminEmails(env.ADMIN_EMAILS);

export const handler: PreTokenGenerationTriggerHandler = async (event) => {
  const attrs = event.request.userAttributes;
  // Only a verified address counts, so nobody can claim an admin's email without owning it.
  if (attrs.email_verified !== 'true' || !isAdminEmail(attrs.email, admins)) return event;

  const groups = new Set(event.request.groupConfiguration?.groupsToOverride ?? []);
  groups.add(ADMIN_GROUP);
  event.response = {
    claimsOverrideDetails: {
      ...event.response?.claimsOverrideDetails,
      // Overrides cognito:groups in both the ID and access tokens.
      groupOverrideDetails: { groupsToOverride: [...groups] },
    },
  };
  return event;
};
