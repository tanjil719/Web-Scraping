import { Controller, Get, Res } from '@nestjs/common';
import { AppService } from './app.service';
import { Response } from 'express'; // Import from express for proper typing

@Controller('scraper')
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get('/medicine-data')
  async getMedicineData(@Res() res: Response) {
    await this.appService.scrapeAndDownloadExcel(res);
  }
}
