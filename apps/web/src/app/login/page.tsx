import { administratorOrganizations, reviewerOrganizations } from '@/lib/server/management-login';
import { WorkspaceLogin } from './WorkspaceLogin';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return <WorkspaceLogin adminOrgs={administratorOrganizations()} reviewOrgs={reviewerOrganizations()} />;
}
