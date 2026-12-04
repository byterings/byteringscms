import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  createCustomRoleSchema,
  updateCustomRoleSchema,
  type CreateCustomRole,
  type UpdateCustomRole,
} from '@byterings-dev/contracts';
import { RequirePermissions, RequireUser } from '../auth/auth.decorators';
import { Ctx, requireTenant, type RequestContext } from '../common/request-context';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RolesService } from './roles.service';

@Controller('admin/roles')
@RequireUser()
@RequirePermissions('roles:manage')
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  async list(@Ctx() ctx: RequestContext) {
    return { data: await this.roles.list(requireTenant(ctx)) };
  }

  @Post()
  async create(
    @Ctx() ctx: RequestContext,
    @Body(new ZodValidationPipe(createCustomRoleSchema)) body: CreateCustomRole,
  ) {
    return { data: await this.roles.create(requireTenant(ctx), body) };
  }

  @Patch(':id')
  async update(
    @Ctx() ctx: RequestContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateCustomRoleSchema)) body: UpdateCustomRole,
  ) {
    return { data: await this.roles.update(requireTenant(ctx), id, body) };
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Ctx() ctx: RequestContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.roles.remove(requireTenant(ctx), id);
  }
}
