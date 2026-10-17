import {
  Body,
  Controller,
  Get,
  Injectable,
  Module,
  Post,
} from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { Schema, type Model } from 'mongoose';
import { CurrentUserId } from '../common/auth.js';
import {
  Models,
  userIdFilter,
  type AreaDoc,
  type UserDoc,
} from '../database/schemas.js';
import { DomainError, type GeoPoint } from '../domain/index.js';

export interface AddressMatch {
  point: GeoPoint;
  label: string;
  kind?: string;
}
interface Cache {
  _id: string;
  matches: AddressMatch[];
  expiresAt: Date;
}
interface SavedLocation {
  _id: string;
  address: string;
  point: GeoPoint;
  updatedAt: string;
}
const SavedLocationSchema: Schema<SavedLocation> = new Schema<SavedLocation>(
  {
    _id: String,
    address: String,
    point: Schema.Types.Mixed,
    updatedAt: String,
  },
  { collection: 'customerlocations', versionKey: false },
);
const CacheSchema: Schema<Cache> = new Schema<Cache>(
  { _id: String, matches: Schema.Types.Mixed, expiresAt: Date },
  { collection: 'geocache', versionKey: false },
);
export const validPoint = (point: unknown): point is GeoPoint => {
  const p = point as Partial<GeoPoint> | null;
  return (
    !!p &&
    typeof p.latitude === 'number' &&
    Number.isFinite(p.latitude) &&
    Math.abs(p.latitude) <= 90 &&
    typeof p.longitude === 'number' &&
    Number.isFinite(p.longitude) &&
    Math.abs(p.longitude) <= 180
  );
};

@Injectable()
export class GeocodingService {
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequest = 0;
  private readonly pending = new Map<string, Promise<AddressMatch[]>>();
  constructor(@InjectModel('GeoCache') private readonly cache: Model<Cache>) {}

  async search(value: unknown): Promise<AddressMatch[]> {
    if (
      typeof value !== 'string' ||
      value.trim().length < 3 ||
      value.length > 500
    )
      throw new DomainError('invalid_address', 'Nhập địa chỉ đầy đủ.', 400);
    const query = value.trim().replace(/\s+/g, ' ');
    const key = createHash('sha256')
      .update(query.toLocaleLowerCase('vi'))
      .digest('hex');
    const cached = await this.cache
      .findOne({ _id: key, expiresAt: { $gt: new Date() } })
      .lean();
    if (cached) return cached.matches;
    const existing = this.pending.get(key);
    if (existing) return existing;
    if (this.pending.size >= 10)
      throw new DomainError(
        'geocoder_busy',
        'Tra cứu đang bận. Hãy thử lại sau.',
        429,
      );
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        const delay = 1100 - (Date.now() - this.lastRequest);
        if (delay > 0)
          await new Promise((resolve) => setTimeout(resolve, delay));
        this.lastRequest = Date.now();
        try {
          const url = new URL(
            process.env.PHOTON_URL || 'https://photon.komoot.io/api/',
          );
          url.searchParams.set('q', query);
          url.searchParams.set('limit', '5');
          const response = await fetch(url, {
            headers: {
              Accept: 'application/json',
              'User-Agent': 'EcoBite/0.1 address lookup',
            },
            signal: AbortSignal.timeout(8000),
          });
          if (!response.ok) throw new Error('provider_failed');
          const data = (await response.json()) as {
            features?: {
              geometry?: { coordinates?: unknown[] };
              properties?: Record<string, unknown>;
            }[];
          };
          const matches: AddressMatch[] = [];
          for (const row of data.features ?? []) {
            const point = {
              latitude: row.geometry?.coordinates?.[1],
              longitude: row.geometry?.coordinates?.[0],
            };
            if (!validPoint(point)) continue;
            const props = row.properties ?? {};
            const label = [
              ...new Set(
                [
                  'name',
                  'housenumber',
                  'street',
                  'district',
                  'city',
                  'state',
                  'country',
                ]
                  .map((k) => props[k])
                  .filter(
                    (v): v is string => typeof v === 'string' && !!v.trim(),
                  ),
              ),
            ].join(', ');
            if (label) matches.push({ point, label, ...(typeof props.type === 'string' ? { kind: props.type } : {}) });
          }
          await this.cache.updateOne(
            { _id: key },
            {
              $set: {
                matches,
                expiresAt: new Date(Date.now() + 30 * 86400000),
              },
            },
            { upsert: true },
          );
          return matches;
        } catch {
          throw new DomainError(
            'geocoder_unavailable',
            'Không tra cứu được địa chỉ. Thử lại hoặc nhập tọa độ.',
            502,
          );
        }
      })
      .finally(() => {
        this.pending.delete(key);
      });
    this.pending.set(key, task);
    this.queue = task;
    return task;
  }
}

@Controller('location')
export class LocationController {
  constructor(
    private readonly geocoder: GeocodingService,
    @InjectModel(Models.User) private readonly users: Model<UserDoc>,
    @InjectModel(Models.Area) private readonly areas: Model<AreaDoc>,
    @InjectModel('CustomerLocation')
    private readonly saved: Model<SavedLocation>,
  ) {}

  @Post('search')
  search(@Body() body: Record<string, unknown>) {
    return this.geocoder.search(body.address);
  }

  @Get('saved')
  async savedLocation(@CurrentUserId() userId: string) {
    const row = await this.saved.findById(userId).lean();
    return row ? { address: row.address, point: row.point } : null;
  }

  @Post('saved')
  async saveLocation(
    @CurrentUserId() userId: string,
    @Body() body: Record<string, unknown>,
  ) {
    if (body.point === null && body.address === '') {
      await this.saved.deleteOne({ _id: userId });
      return null;
    }
    if (
      typeof body.address !== 'string' ||
      body.address.trim().length < 3 ||
      body.address.length > 500 ||
      !validPoint(body.point)
    )
      throw new DomainError(
        'invalid_location',
        'Chọn địa chỉ và vị trí hợp lệ trên bản đồ.',
        400,
      );
    const result = {
      address: body.address.trim(),
      point: { latitude: body.point.latitude, longitude: body.point.longitude },
    };
    await this.saved.updateOne(
      { _id: userId },
      { $set: { ...result, updatedAt: new Date().toISOString() } },
      { upsert: true },
    );
    return result;
  }

  @Get('origin')
  async origin(@CurrentUserId() userId: string) {
    const saved = await this.saved.findById(userId).lean();
    if (saved && validPoint(saved.point))
      return {
        point: saved.point,
        source: 'account_address',
        label: saved.address,
      };
    const user = await this.users.findOne(userIdFilter(userId)).lean();
    const area = user?.selectedAreaId
      ? await this.areas.findById(user.selectedAreaId).lean()
      : null;
    if (!area)
      throw new DomainError(
        'saved_location_missing',
        'Chọn khu vực trong tài khoản để tính khoảng cách khi không có GPS.',
        404,
      );
    const matches = await this.geocoder.search(
      `${area.name}, ${area.city}, Việt Nam`,
    );
    if (!matches[0])
      throw new DomainError(
        'location_not_found',
        'Không tìm thấy vị trí khu vực đã lưu.',
        404,
      );
    return {
      point: matches[0].point,
      source: 'account_area',
      label: `${area.name}, ${area.city} (ước tính từ tâm khu vực)`,
    };
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: 'GeoCache', schema: CacheSchema },
      { name: 'CustomerLocation', schema: SavedLocationSchema },
    ]),
  ],
  providers: [GeocodingService],
  controllers: [LocationController],
  exports: [GeocodingService],
})
export class LocationModule {}
