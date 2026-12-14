import { Body, Controller, Inject, Post, Req } from '@nestjs/common';
import { BatchInvestigations } from './batch-investigation.js';
import type { AuthenticatedRequest } from './auth.js';

@Controller('api/v1/batch-investigations')
export class BatchInvestigationController {
  constructor(@Inject(BatchInvestigations) private readonly tasks:BatchInvestigations) {}
  @Post('open')
  open(@Req() req:AuthenticatedRequest,@Body() body:unknown){return this.tasks.open(req.actor,body);}
  @Post('cancel')
  cancel(@Req() req:AuthenticatedRequest,@Body() body:unknown){return this.tasks.cancel(req.actor,body);}
  @Post('advance')
  advance(@Req() req:AuthenticatedRequest,@Body() body:unknown){return this.tasks.advance(req.actor,body);}
}
