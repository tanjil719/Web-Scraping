import { Injectable, Res } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import * as ExcelJS from 'exceljs';
import { Response } from 'express';

@Injectable()
export class AppService {
  // ? Bright Data Browser API WebSocket URL (from your dashboard)
  private readonly BRIGHT_DATA_WS_URL =
    'wss://brd-customer-hl_f99497c6-zone-test:yx9ozfx911u4@brd.superproxy.io:9222';

  async scrapeAndDownloadExcel(@Res() res: Response): Promise<void> {
    console.log('Connecting to Bright Data Browser API...');

    // ? Connect to Bright Data's cloud browser via WebSocket
    // Instead of launching a local browser, we CONNECT to their remote browser
    const browser = await puppeteer.connect({
      browserWSEndpoint: this.BRIGHT_DATA_WS_URL,
    });

    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });

    const medicines: {
      id: number;
      productName: string;
      generic_id: number;
      company_id: number;
      verified: number;
      generic_name: string;
      company_name: string;
      salePrice: string;
      purchasePrice: string;
      strength: string;
      form: string;
      volume: string;
      quantityInBox: number;
      medicine: boolean;
      productDetails: string;
    }[] = [];

    console.log('Connected! Starting Medex scraping...');

    for (let i = 1; i < 5; i++) {
      const pageUrl = `https://medex.com.bd/brands?herbal=1&page=${i}`;
      console.log(`\nNavigating to Page ${i}: ${pageUrl}`);

      let pageLoaded = false;
      let attempt = 0;
      const maxAttempts = 3;

      while (!pageLoaded && attempt < maxAttempts) {
        try {
          // ? Directly navigate - Bright Data handles proxy/unblocking automatically
          await page.goto(pageUrl, {
            waitUntil: 'networkidle2',
            timeout: 120000,
          });

          pageLoaded = true;
          console.log(`\tPage ${i} loaded successfully.`);
        } catch (error) {
          attempt++;
          console.error(
            `\tAttempt ${attempt} failed for page ${i}: ${error.message}`,
          );

          if (attempt < maxAttempts) {
            // Wait before retrying (1s, 2s, 3s)
            await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
          } else {
            console.error(
              `\tFailed to load page ${i} after ${maxAttempts} attempts. Skipping.`,
            );
          }
        }
      }

      if (!pageLoaded) continue;

      // ? Extract medicine links (same as before - no change needed here)
      const medicineLinks: string[] = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('.hoverable-block'))
          .map((element) => (element as HTMLAnchorElement).href)
          .filter((href) => href && href.includes('/brands/'));
      });

      console.log(`Found ${medicineLinks.length} medicines on Page ${i}`);

      // Visit each medicine page
      for (const [index, link] of medicineLinks.entries()) {
        console.log(
          `\tProcessing medicine ${index + 1} of ${medicineLinks.length}`,
        );

        let attempt = 0;
        const maxAttempts = 3;
        let medicineLoaded = false;

        while (attempt < maxAttempts && !medicineLoaded) {
          try {
            // ? Just navigate directly - proxy is handled by Bright Data
            await page.goto(link, {
              waitUntil: 'networkidle2',
              timeout: 120000,
            });

            medicineLoaded = true;
          } catch (error) {
            attempt++;
            console.error(
              `\tAttempt ${attempt} failed for medicine ${index + 1}: ${error.message}`,
            );

            if (attempt < maxAttempts) {
              await new Promise((resolve) =>
                setTimeout(resolve, 1000 * attempt),
              );
            }
          }
        }

        if (!medicineLoaded) continue;

        // ? All your existing page.evaluate() calls remain EXACTLY the same
        let productName = await page.evaluate(() => {
          const el = document.querySelector('h1.page-heading-1-l');
          if (!el) return '';
          return el.childNodes[0]?.textContent?.trim() || '';
        });

        let genericName = await page.evaluate(() => {
          const el = document.querySelector(
            'a[href^="https://medex.com.bd/generics/"]',
          ) as HTMLElement | null;
          return el?.innerText.trim() || '';
        });

        let companyName = await page.evaluate(() => {
          const el = document.querySelector(
            'a[href^="https://medex.com.bd/companies/"]',
          ) as HTMLElement | null;
          return el?.innerText.trim() || '';
        });

        let strength = await page.evaluate(() => {
          const el = document.querySelector(
            'div[title="Strength"]',
          ) as HTMLElement | null;
          return el?.innerText.trim() || '';
        });

        let form = await page.evaluate(() => {
          const el = document.querySelector(
            '.h1-subtitle[title="Dosage Form"]',
          ) as HTMLElement | null;
          return el?.innerText.trim() || '';
        });

        // ? Packages extraction - same as before
        const packages = await page.evaluate(() => {
          const packagesWrapper = document.querySelector(
            '.col-xs-12.packages-wrapper',
          ) as HTMLElement | null;
          if (!packagesWrapper) return [];

          const containers = Array.from(
            packagesWrapper.querySelectorAll('.package-container'),
          ) as HTMLElement[];

          return containers.map((container) => {
            const labelSpan = container.querySelector(
              'span',
            ) as HTMLElement | null;
            const priceSpan = container.querySelectorAll(
              'span',
            )[1] as HTMLElement | null;
            const packSizeInfo = container.querySelector(
              '.pack-size-info',
            ) as HTMLElement | null;

            return {
              label: labelSpan?.innerText.trim() || '',
              price: priceSpan?.innerText.trim() || '',
              packInfo: packSizeInfo?.innerText.trim() || '',
            };
          });
        });

        // ? Package processing logic - same as before
        packages.forEach(({ label, price, packInfo }) => {
          let cleanedPrice = price.replace('?', '').replace(/,/g, '').trim();
          let vol = '';
          let qtyInBox = 1;
          let salePrice = '';

          if (packInfo) {
            const matchWithX = packInfo.match(/\((\d+)\s*x\s*(\d+):/);
            if (matchWithX && matchWithX[1] && matchWithX[2]) {
              const qtyPerPack = parseInt(matchWithX[1], 10);
              const packs = parseInt(matchWithX[2], 10);
              const specificPackSizes = [30, 60, 90, 21, 15];
              qtyInBox =
                qtyPerPack === 1 && specificPackSizes.includes(packs)
                  ? 1
                  : qtyPerPack * packs;
            } else {
              const matchSinglePack = packInfo.match(/\((\d+)'s pack:/);
              if (matchSinglePack && matchSinglePack[1]) {
                qtyInBox = parseInt(matchSinglePack[1], 10);
              }
            }
          }

          const matchWithX = packInfo.match(
            /\((\d+)\s*x\s*(\d+):\s*?\s*([\d,\.]+)/,
          );
          if (matchWithX && matchWithX[1] && matchWithX[2] && matchWithX[3]) {
            const qtyPerPack = parseInt(matchWithX[1], 10);
            const packPrice = matchWithX[3].replace(/,/g, '').trim();
            if (qtyPerPack === 1) {
              cleanedPrice = packPrice;
            }
          }

          if (label.toLowerCase() === 'unit price:') {
            salePrice = cleanedPrice;
            vol = '';
          } else {
            salePrice = cleanedPrice;
            vol = label.replace(/:|\s*$/, '').trim();
            if (
              vol.toLowerCase() === 'each device' ||
              vol.toLowerCase() === 'per pack' ||
              vol.toLowerCase() === 'each pen needle' ||
              vol.toLowerCase() === 'each nasal inhaler stick'
            ) {
              vol = '';
            }
          }

          const purchasePrice = salePrice
            ? (parseFloat(salePrice.replace(/,/g, '')) * 0.88)
                .toFixed(2)
                .toString()
            : '';

          const productDetails =
            `${productName} ${form} ${strength} ${vol}`.trim();

          medicines.push({
            id: 0,
            productName,
            generic_id: 0,
            company_id: 0,
            verified: 1,
            generic_name: genericName,
            company_name: companyName,
            salePrice,
            purchasePrice,
            strength,
            form,
            volume: vol,
            quantityInBox: qtyInBox,
            medicine: true,
            productDetails,
          });
        });
      }

      // Delay between pages to mimic human behavior
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * 5000 + 3000),
      );
    }

    // ? Use disconnect() instead of close() - we don't own this browser!
    await browser.disconnect();
    console.log('\nScraping complete!');

    // ? Excel generation - same as before
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Medicines');

    worksheet.columns = [
      { header: 'id', key: 'id', width: 5 },
      { header: 'productName', key: 'productName', width: 30 },
      { header: 'generic_id', key: 'generic_id', width: 10 },
      { header: 'company_id', key: 'company_id', width: 10 },
      { header: 'verified', key: 'verified', width: 10 },
      { header: 'generic_name', key: 'generic_name', width: 30 },
      { header: 'company_name', key: 'company_name', width: 20 },
      { header: 'salePrice', key: 'salePrice', width: 15 },
      { header: 'purchasePrice', key: 'purchasePrice', width: 15 },
      { header: 'strength', key: 'strength', width: 15 },
      { header: 'form', key: 'form', width: 15 },
      { header: 'volume', key: 'volume', width: 15 },
      { header: 'quantityInBox', key: 'quantityInBox', width: 15 },
      { header: 'medicine', key: 'medicine', width: 10 },
      { header: 'productDetails', key: 'productDetails', width: 40 },
    ];

    medicines.forEach((medicine) => {
      worksheet.addRow(medicine);
    });

    res.setHeader('Content-Disposition', 'attachment; filename=medicines.xlsx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    await workbook.xlsx.write(res);
    res.end();
  }
}
