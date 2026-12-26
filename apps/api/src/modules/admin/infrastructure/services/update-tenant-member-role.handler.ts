import { Injectable } from '@nestjs/common';
import type {
  AdminMemberItem,
  UpdateTenantMemberRoleRequest
} from '@personal-erp/contracts';
import type { RequiredWorkspaceContext } from '../../../../common/auth/required-workspace.util';
import { WorkspaceAuditEventsService } from '../../../../common/infrastructure/operational/workspace-audit-events.service';
import type { RequestWithContext } from '../../../../common/infrastructure/operational/request-context';
import { AdminMemberCommandSupportService } from './admin-member-command.support';
import { mapAdminMemberToItem } from '../../application/mappers/admin.mapper';

@Injectable()
export class UpdateTenantMemberRoleHandler {
  constructor(
    private readonly auditEvents: WorkspaceAuditEventsService,
    private readonly commandSupport: AdminMemberCommandSupportService
  ) {}

  async execute(
    workspace: RequiredWorkspaceContext,
    request: RequestWithContext,
    membershipId: string,
    input: UpdateTenantMemberRoleRequest
  ): Promise<AdminMemberItem> {
    const { membership, updated } = await this.commandSupport.changeMembership(
      workspace,
      membershipId,
      { role: input.role }
    );

    await this.auditEvents.record({
      workspace,
      request,
      eventCategory: 'admin_member',
      eventName: 'admin.member_role_updated',
      action: 'admin_member.update_role',
      resourceType: 'tenant_membership',
      resourceId: membership.id,
      result: 'SUCCESS',
      metadata: {
        previousRole: membership.role,
        nextRole: input.role
      }
    });

    return mapAdminMemberToItem(updated);
  }
}
