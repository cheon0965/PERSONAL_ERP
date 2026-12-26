import { ApplicationService } from '../../../../common/application/application-service.decorator';
import type {
  AuthenticatedUser,
  CancelCarryForwardRequest,
  CancelCarryForwardResponse
} from '@personal-erp/contracts';
import { requireCurrentWorkspace } from '../../../../common/auth/required-workspace.util';
import { assertWorkspaceActionAllowed } from '../../../../common/auth/workspace-action.policy';
import { CarryForwardCancellationPort } from '../ports/carry-forward-cancellation.port';

@ApplicationService()
export class CancelCarryForwardUseCase {
  constructor(
    private readonly cancellationPort: CarryForwardCancellationPort
  ) {}

  async execute(
    user: AuthenticatedUser,
    carryForwardRecordId: string,
    input: CancelCarryForwardRequest
  ): Promise<CancelCarryForwardResponse> {
    const workspace = requireCurrentWorkspace(user);
    assertCancelPermission(workspace.membershipRole);

    return this.cancellationPort.cancelInWorkspace({
      tenantId: workspace.tenantId,
      ledgerId: workspace.ledgerId,
      carryForwardRecordId,
      reason: input.reason
    });
  }
}

function assertCancelPermission(
  membershipRole: ReturnType<typeof requireCurrentWorkspace>['membershipRole']
) {
  return assertWorkspaceActionAllowed(membershipRole, 'carry_forward.cancel');
}
