import { Body, Controller, Delete, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { CurrentUserId } from '../common/auth.js';
import { AssistantMessageDto, type AssistantReply } from './assistant.dto.js';
import { AssistantService } from './assistant.service.js';

/**
 * The customer app's door to the AI Assistant. Authenticated: the user is the JWT subject, the body never carries a user id,
 * and a conversation id only works for the user who started it.
 */
@ApiTags('assistant')
@ApiBearerAuth()
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** One turn. Omit `conversationId` to start a new conversation. */
  @Post('message')
  @HttpCode(200)
  message(@CurrentUserId() userId: string, @Body() body: AssistantMessageDto): Promise<AssistantReply> {
    return this.assistant.handleMessage(userId, body);
  }

  /** "New conversation": forgets the stored context (including allergies said in it). Idempotent. */
  @Delete('conversations/:id')
  @HttpCode(204)
  discard(@CurrentUserId() userId: string, @Param('id') id: string): void {
    this.assistant.discard(userId, id);
  }
}
