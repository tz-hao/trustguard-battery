import { Controller, Get, GoneException, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedRequest } from './auth.js';
import { AiService } from './ai.js';

@ApiTags('ai-advisory')
@Controller('api/v1/ai')
export class AiController {
  constructor(@Inject(AiService) private readonly ai: AiService) {}

  @Get('status')
  @ApiOperation({ summary: '查询 DeepSeek 配置状态；不发起外部请求，不表示连通性已验证' })
  status() { return this.ai.status(); }

  @Get('assets/:assetId/latest')
  latest(@Req() req: AuthenticatedRequest, @Param('assetId') assetId: string) {
    return this.ai.latest(req.actor, assetId);
  }

  @Post('analyses')
  @ApiOperation({summary:'普通问答入口已退役；历史分析仍可按权限读取。'})
  retired() { throw new GoneException({code:'AI_CHAT_RETIRED'}); }

  @Get('analyses/:requestId')
  @ApiOperation({ summary: '查询本人分析结果；重新核验当前资产权限并标记证据是否过期' })
  get(@Req() req: AuthenticatedRequest, @Param('requestId') requestId: string) { return this.ai.get(req.actor, requestId); }
}
