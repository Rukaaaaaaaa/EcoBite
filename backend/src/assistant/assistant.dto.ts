import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class AssistantMessageDto {
  @ApiPropertyOptional({ description: 'Omit on the first message of a conversation.', example: 'cnv_8f3a21' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  conversationId?: string;

  @ApiProperty({ example: 'Mình bị dị ứng đậu phộng, tìm cơm dưới 50k ở Cầu Giấy.', description: '1 to 500 characters after trimming.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  message: string;
}

/** One recommended bag. Everything comes from the backend's own catalog record, never from the AI. */
export interface AssistantRecommendation {
  bagId: string;
  restaurantId: string;
  name: string;
  restaurantName: string;
  price: number;
  originalPrice: number;
  discountPercent: number;
  left: number;
  pickupLabel: string;
  art: string;
  /** Short lines built from the bag's data ("Giá trong ngân sách", "Còn 3 túi"...). */
  reasons: string[];
  safety: {
    /** Avoided items the bag's data explicitly settles (the restaurant says it does not contain them). */
    verified: string[];
    /** Avoided items the data cannot settle: shown only for a taste avoidance, never for an allergy / medical one. */
    unverified: string[];
  };
}

export interface AssistantReply {
  conversationId: string;
  action: string | null;
  text: string;
  recommendations: AssistantRecommendation[];
  warningText: string | null;
  notices: string[];
}
