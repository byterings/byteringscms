import { Global, Module } from '@nestjs/common';
import { SetupController } from './setup.controller';
import { SetupService } from './setup.service';
import { TenancyService } from './tenancy.service';
import { CurrentTenantController, PlatformTenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Global()
@Module({
  controllers: [
    SetupController,
    CurrentTenantController,
    PlatformTenantsController,
    RolesController,
  ],
  providers: [TenancyService, TenantsService, SetupService, RolesService],
  exports: [TenancyService, TenantsService, SetupService, RolesService],
})
export class TenancyModule {}
