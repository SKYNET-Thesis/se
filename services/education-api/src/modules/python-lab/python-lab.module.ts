import { Module } from "@nestjs/common";
import { DevicesModule } from "../devices/devices.module";
import { IdentityModule } from "../identity/identity.module";
import { PythonLabController, PythonLabDeviceController } from "./python-lab.controller";
import { PythonLabService } from "./python-lab.service";

@Module({ imports: [IdentityModule, DevicesModule], controllers: [PythonLabController, PythonLabDeviceController], providers: [PythonLabService] })
export class PythonLabModule {}
