import { Controller, Get, NotFoundException, Param, Query } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';

import { Public } from '../common/auth.js';
import { CatalogService } from './catalog.service.js';

const orNotFound = <T>(value: T | null, what: string): T => {
  if (value === null) throw new NotFoundException(`${what} not found`);
  return value;
};

/** Discovery data. Public: no account needed to browse. */
@ApiTags('catalog')
@Public()
@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('areas')
  listAreas() {
    return this.catalog.listAreas();
  }

  @Get('categories')
  listCategories() {
    return this.catalog.listCategories();
  }

  @Get('restaurants')
  @ApiQuery({ name: 'q', required: false })
  listRestaurants(@Query('q') q?: string) {
    return this.catalog.listRestaurants(q);
  }

  @Get('restaurants/:id')
  async getRestaurant(@Param('id') id: string) {
    return orNotFound(await this.catalog.getRestaurant(id), 'Restaurant');
  }

  /** Today's pickup times with remaining places. */
  @Get('restaurants/:id/pickup-slots')
  listPickupSlots(@Param('id') id: string) {
    return this.catalog.listPickupSlots(id);
  }

  @Get('food-bags')
  @ApiQuery({ name: 'restaurantId', required: false })
  listFoodBags(@Query('restaurantId') restaurantId?: string) {
    return this.catalog.listFoodBags(restaurantId);
  }

  @Get('food-bags/:id')
  async getFoodBag(@Param('id') id: string) {
    return orNotFound(await this.catalog.getFoodBag(id), 'Food bag');
  }

  @Get('pickup-locations/:id')
  async getPickupLocation(@Param('id') id: string) {
    return orNotFound(await this.catalog.getPickupLocation(id), 'Pickup location');
  }

  @Get('promos')
  listPromos() {
    return this.catalog.listPromos();
  }
}
