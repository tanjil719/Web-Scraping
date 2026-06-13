import { Injectable, Res } from '@nestjs/common';
import * as puppeteer from 'puppeteer';
import axios, { AxiosError } from 'axios';
import axiosRetry from 'axios-retry';
import * as ExcelJS from 'exceljs';
import { Response } from 'express';

@Injectable()
export class AppService {
  // constructor() {
  //   // Configure axios-retry for 504 errors, retry up to 3 times with exponential backoff
  //   axiosRetry(axios, {
  //     retries: 3,
  //     retryDelay: (retryCount) => {
  //       return retryCount * 1000; // 1s, 2s, 3s delays
  //     },
  //     retryCondition: (error) => {
  //       return error.response?.status === 504; // Retry only on 504
  //     },
  //   });
  // }

  constructor() {
    // Configure axios-retry for 504 and 500 errors, retry up to 3 times with exponential backoff
    axiosRetry(axios, {
      retries: 3,
      retryDelay: (retryCount) => {
        return retryCount * 1000; // 1s, 2s, 3s delays
      },
      retryCondition: (error) => {
        return error.response?.status === 504 || error.response?.status === 500; // Retry on 504 or 500
      },
    });
  }


  async scrapeAndDownloadExcel(@Res() res: Response): Promise<void> {
    const browser = await puppeteer.launch({
      headless: true, // Set to true for production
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
    }[] = []; // Updated to reflect new condition and column order

    console.log('Starting Medex scraping with Bright Data Web Unlocker API...');

    for (let i = 1; i < 11; i++) {
      // const pageUrl = `https://medex.com.bd/brands?herbal=1&page=${i}`;
      const pageUrl = `https://medex.com.bd/brands?page=${i}`;
      console.log(`\nNavigating to Page ${i}: ${pageUrl}`);

      let pageLoaded = false;
      let attempt = 0;
      const maxAttempts = 3;

      while (!pageLoaded && attempt < maxAttempts) {
        try {
          // Use Bright Data Web Unlocker API with POST request, matching the curl command
          const unlockResponse = await axios.post(
            'https://api.brightdata.com/request',
            {
              zone: 'new_unlock',
              url: pageUrl,
              format: 'raw',
            },
            {
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer b8cd8f4a-2925-451d-928d-ea19615aceab`,
              },
              responseType: 'text', // Get raw HTML
              timeout: 120000, // Increased to 2 minutes for slow responses
            },
          );

          // Inject the unblocked HTML into Puppeteer for parsing
          await page.setContent(unlockResponse.data, {
            waitUntil: 'networkidle2',
            timeout: 120000,
          });

          pageLoaded = true;
        } catch (error) {
          if (
            error instanceof AxiosError &&
            (error.response?.status === 504 || error.response?.status === 500)
          ) {
            console.error(
              `\t${error.response?.status} Error on page ${i} (Attempt ${attempt + 1}): ${error.message}`,
            );
            attempt++;
            if (attempt < maxAttempts) {
              await new Promise((resolve) =>
                setTimeout(resolve, 1000 * attempt),
              ); // Wait longer per attempt (1s, 2s, 3s)
              continue; // Retry
            }
          } else {
            console.error(
              `Error on page ${i}: ${error.message} (Status: ${error.response?.status})`,
            );
            if (error.response?.status === 404) {
              console.error(
                '404 Error: Verify zone configuration, URL, premium domains, or contact Bright Data support.',
              );
            } else if (error.response?.status === 402) {
              console.error(
                '402 Payment Required: Check account balance or add funds.',
              );
            }
            break; // Exit loop on non-504/500 errors
          }
        }
      }

      if (!pageLoaded) {
        console.error(
          `Failed to load page ${i} after ${maxAttempts} attempts. Skipping to next page.`,
        );
        continue; // Skip to next page if all retries fail
      }

      // Extract medicine links from the listing page
      const medicineLinks: string[] = await page.evaluate(() => {
        return Array.from(document.querySelectorAll('.hoverable-block'))
          .map((element) => (element as HTMLAnchorElement).href)
          .filter((href) => href && href.includes('/brands/'));
      });

      console.log(`Found ${medicineLinks.length} medicines on Page ${i}`);

      // Visit each medicine page to extract details for Tablet, Capsule, or Powder for Suspension
      for (const [index, link] of medicineLinks.entries()) {
        console.log(
          `\tProcessing medicine ${index + 1} of ${medicineLinks.length} `,
        );

        let medicineType = 'Unknown';
        let attempt = 0;
        const maxAttempts = 3;

        while (attempt < maxAttempts) {
          try {
            // Use Bright Data Web Unlocker API to fetch unblocked content for the medicine page
            const medicineResponse = await axios.post(
              'https://api.brightdata.com/request',
              {
                zone: 'new_unlock',
                url: link,
                format: 'raw',
              },
              {
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer b8cd8f4a-2925-451d-928d-ea19615aceab`,
                },
                responseType: 'text', // Get raw HTML
                timeout: 120000, // Increased to 2 minutes
              },
            );

            // Inject the unblocked HTML into Puppeteer for parsing
            await page.setContent(medicineResponse.data, {
              waitUntil: 'networkidle2',
              timeout: 120000,
            });

            // Extract medicine type using the specified selector with proper typing
            medicineType = await page.evaluate(() => {
              const typeElement = document.querySelector(
                '.h1-subtitle[title="Dosage Form"]',
              ) as HTMLElement | null;
              if (!typeElement) {
                console.error('\tMedicine type element not found.');
                return 'Unknown';
              }
              return typeElement.innerText.trim() ?? 'Unknown';
            });

            break; // Exit loop on success
          } catch (error) {
            if (
              error instanceof AxiosError &&
              (error.response?.status === 504 || error.response?.status === 500)
            ) {
              console.error(
                `\t${error.response?.status} Error on medicine ${index + 1} (Attempt ${attempt + 1}): ${error.message}`,
              );
              attempt++;
              if (attempt < maxAttempts) {
                await new Promise((resolve) =>
                  setTimeout(resolve, 1000 * attempt),
                ); // Wait longer per attempt (1s, 2s, 3s)
                continue; // Retry
              }
            } else {
              console.error(
                `\tError on medicine ${index + 1}: ${error.message}`,
              );
              break; // Exit loop on non-504/500 errors
            }
          }
        }

        // Split condition checking for each field
        let productName = '';
        productName = await page.evaluate(() => {
          const productNameElement = document.querySelector(
            'h1.page-heading-1-l',
          );

          // Ensure productNameElement exists before accessing its properties
          if (!productNameElement) return '';

          // Extract only the first text node (ignoring <small>)
          return productNameElement.childNodes[0]?.textContent?.trim() || '';
        });

        let genericName = '';
        genericName = await page.evaluate(() => {
          const genericNameElement = document.querySelector(
            'a[href^="https://medex.com.bd/generics/"]',
          ) as HTMLElement | null;
          return genericNameElement?.innerText.trim() || '';
        });

        let companyName = '';

        companyName = await page.evaluate(() => {
          const companyNameElement = document.querySelector(
            'a[href^="https://medex.com.bd/companies/"]',
          ) as HTMLElement | null;
          return companyNameElement?.innerText.trim() || '';
        });

        let strength = '';

        strength = await page.evaluate(() => {
          const strengthElement = document.querySelector(
            'div[title="Strength"]',
          ) as HTMLElement | null;
          return strengthElement?.innerText.trim() || '';
        });

        let form = '';

        form = await page.evaluate(() => {
          const formElement = document.querySelector(
            '.h1-subtitle[title="Dosage Form"]',
          ) as HTMLElement | null;
          return formElement?.innerText.trim() || '';
        });

        let volume = '';
        let salePrice = '';

        // Get all package containers to handle multiple pricing options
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

            const label = labelSpan?.innerText.trim() || '';
            const price = priceSpan?.innerText.trim() || '';
            const packInfo = packSizeInfo?.innerText.trim() || '';

            return { label, price, packInfo };
          });
        });

        // Process each package to create a row for each pricing option
        packages.forEach(({ label, price, packInfo }) => {
          // Clean price to remove "৳" and extra spaces
          let cleanedPrice = price.replace('৳', '').replace(/,/g, '').trim();

          let vol = '';
          let qtyInBox = 1; // Use the calculated quantityInBox from above

          if (packInfo) {
            // Check if 'x' is present in pack info (e.g., (6 x 10: ৳ 720.00) or (1 x 10: ৳ 120.00))
            const matchWithX = packInfo.match(/\((\d+)\s*x\s*(\d+):/);

            if (matchWithX && matchWithX[1] && matchWithX[2]) {
              const qtyPerPack = parseInt(matchWithX[1], 10);
              const packs = parseInt(matchWithX[2], 10);

              // Special case: Only for specific patterns 1×30, 1×60, 1×90, 1×21, set quantityInBox to 1
              // For all other cases (1×35, 1×25, 6×10, etc.), multiply qtyPerPack * packs
              const specificPackSizes = [30, 60, 90, 21, 15];
              qtyInBox =
                qtyPerPack === 1 && specificPackSizes.includes(packs)
                  ? 1
                  : qtyPerPack * packs;
            } else {
              // If 'x' is not present, check for single quantity format (20's pack: ৳ 280.00)
              const matchSinglePack = packInfo.match(/\((\d+)'s pack:/);
              if (matchSinglePack && matchSinglePack[1]) {
                qtyInBox = parseInt(matchSinglePack[1], 10); // e.g., 20
              }
            }
          }

          // Check if packInfo contains "1 x something" format
          const matchWithX = packInfo.match(
            /\((\d+)\s*x\s*(\d+):\s*৳\s*([\d,\.]+)/, // Allow numbers with commas
          );

          if (matchWithX && matchWithX[1] && matchWithX[2] && matchWithX[3]) {
            const qtyPerPack = parseInt(matchWithX[1], 10);
            // const packPrice = matchWithX[3].trim(); // Extract price from the format
            const packPrice = matchWithX[3].replace(/,/g, '').trim(); // Remove commas

            // If first number is 1, set salePrice to the extracted pack price
            if (qtyPerPack === 1) {
              cleanedPrice = packPrice; // Set salePrice to the price in the packInfo
            }
          }

          // Set volume and salePrice based on label
          if (label.toLowerCase() === 'unit price:') {
            salePrice = cleanedPrice; // e.g., "12.00"
            vol = ''; // Empty volume for Unit Price
          } else {
            salePrice = cleanedPrice; // e.g., "130.00" or "160.00"
            vol = label.replace(/:|\s*$/, '').trim(); // e.g., "37.5 ml" or "50 ml" (remove ":" and trailing spaces)

            // Check if vol is "Each device" and make it empty
            if (
              vol.toLowerCase() === 'each device' ||
              vol.toLowerCase() === 'per pack' ||
              vol.toLowerCase() === 'each pen need le' ||
              vol.toLowerCase() === 'each nasal inhaler stick'
            ) {
              vol = '';
            }
          }

          const purchasePrice = salePrice
            ? (parseFloat(salePrice.replace(/,/g, '')) * 0.88)
                .toFixed(2)
                .toString()
            : ''; // salePrice - (salePrice * 12%)

          const productDetails =
            `${productName} ${form} ${strength} ${vol}`.trim();

          const medicineData = {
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
          };

          medicines.push(medicineData);
          // console.log(`\tFound medicine: ${JSON.stringify(medicineData)}`);
        });
      }

      // Add a longer delay to mimic human behavior and avoid rate limits
      await new Promise((resolve) =>
        setTimeout(resolve, Math.random() * 5000 + 3000),
      ); // 3–8 second delay between pages
    }

    await browser.close();
    console.log('\nScraping complete!');

    // Generate and stream Excel file directly to the response
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Medicines');

    // Define column headers in the specified sequence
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

    // Add rows with medicine data
    medicines.forEach((medicine) => {
      worksheet.addRow(medicine);
    });

    // Stream the Excel file to the response
    res.setHeader('Content-Disposition', 'attachment; filename=medicines.xlsx');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    await workbook.xlsx.write(res);
    res.end();
  }
}


//******************************************** For Type only *****************************************************//

//   import { Injectable } from '@nestjs/common';
// import * as puppeteer from 'puppeteer';
// import axios, { AxiosError } from 'axios';
// import axiosRetry from 'axios-retry';
//
// @Injectable()
// export class AppService {
//   constructor() {
//     // Configure axios-retry for 504 and 500 errors, retry up to 3 times with exponential backoff
//     axiosRetry(axios, {
//       retries: 3,
//       retryDelay: (retryCount) => {
//         return retryCount * 1000; // 1s, 2s, 3s delays
//       },
//       retryCondition: (error) => {
//         return error.response?.status === 504 || error.response?.status === 500; // Retry on 504 or 500
//       },
//     });
//   }

// async scrapeMedex(): Promise<any> {
//   const browser = await puppeteer.launch({
//     headless: true, // Set to true for production
//   });
//
//   const page = await browser.newPage();
//   await page.setViewport({ width: 1280, height: 800 });
//
//   let totalMedicine = 0;
//   const medicineTypeCounts: Record<string, number> = {};
//   const newMedicineTypeLogs: { type: string; link: string }[] = []; // List to store new medicine type logs
//
//   console.log('Starting Medex scraping with Bright Data Web Unlocker API...');
//
//   for (let i = 1; i <= 814; i++) {
//     const pageUrl = `https://medex.com.bd/brands?page=${i}`;
//     console.log(`\nNavigating to Page ${i}: ${pageUrl}`);
//
//     let pageLoaded = false;
//     let attempt = 0;
//     const maxAttempts = 3;
//
//     while (!pageLoaded && attempt < maxAttempts) {
//       try {
//         // Use Bright Data Web Unlocker API with POST request, matching the curl command
//         const unlockResponse = await axios.post(
//           'https://api.brightdata.com/request',
//           {
//             zone: 'test',
//             url: pageUrl,
//             format: 'raw',
//           },
//           {
//             headers: {
//               'Content-Type': 'application/json',
//               Authorization: `Bearer ad10a751ea778092e855a484594afba72f02c6e90de155b067297a67eb0d0232`,
//             },
//             responseType: 'text', // Get raw HTML
//             timeout: 120000, // Increased to 2 minutes for slow responses
//           },
//         );
//
//         // Inject the unblocked HTML into Puppeteer for parsing
//         await page.setContent(unlockResponse.data, {
//           waitUntil: 'networkidle2',
//           timeout: 120000,
//         });
//
//         pageLoaded = true;
//       } catch (error) {
//         if (
//           error instanceof AxiosError &&
//           (error.response?.status === 504 || error.response?.status === 500)
//         ) {
//           console.error(
//             `\t${error.response?.status} Error on page ${i} (Attempt ${attempt + 1}): ${error.message}`,
//           );
//           attempt++;
//           if (attempt < maxAttempts) {
//             await new Promise((resolve) =>
//               setTimeout(resolve, 1000 * attempt),
//             ); // Wait longer per attempt (1s, 2s, 3s)
//             continue; // Retry
//           }
//         } else {
//           console.error(
//             `Error on page ${i}: ${error.message} (Status: ${error.response?.status})`,
//           );
//           if (error.response?.status === 404) {
//             console.error(
//               '404 Error: Verify zone configuration, URL, premium domains, or contact Bright Data support.',
//             );
//           } else if (error.response?.status === 402) {
//             console.error(
//               '402 Payment Required: Check account balance or add funds.',
//             );
//           }
//           break; // Exit loop on non-504/500 errors
//         }
//       }
//     }
//
//     if (!pageLoaded) {
//       console.error(
//         `Failed to load page ${i} after ${maxAttempts} attempts. Skipping to next page.`,
//       );
//       continue; // Skip to next page if all retries fail
//     }
//
//     // Extract medicine links and types directly from the page using the hoverable-block structure
//     const medicines = await page.evaluate(() => {
//       return Array.from(document.querySelectorAll('.hoverable-block')).map(
//         (element) => {
//           const anchor = element as HTMLAnchorElement;
//           const link = anchor.href;
//           const typeElement = anchor.querySelector(
//             'span.md-icon-container img.dosage-icon',
//           );
//           const type = typeElement
//             ? (typeElement.getAttribute('title') ?? 'Unknown')
//             : 'Unknown';
//           return { link, type };
//         },
//       );
//     });
//
//     console.log(`Found ${medicines.length} medicines on Page ${i}`);
//     totalMedicine += medicines.length;
//
//     // Count medicine types and store new types with their links
//     medicines.forEach(({ link, type }) => {
//       if (!medicineTypeCounts[type]) {
//         medicineTypeCounts[type] = 1;
//         newMedicineTypeLogs.push({ type, link }); // Add to log list
//         console.log(
//           `\t************ New Medicine Type Found: ${type} - Link: ${link}`,
//         );
//       } else {
//         medicineTypeCounts[type]++;
//       }
//     });
//
//     // Add a longer delay to mimic human behavior and avoid rate limits
//     await new Promise((resolve) =>
//       setTimeout(resolve, Math.random() * 5000 + 3000),
//     ); // 3–8 second delay between pages
//   }
//
//   await browser.close();
//   console.log('\nScraping complete!');
//
//   return {
//     totalMedicine,
//     medicineTypeCounts,
//     newMedicineTypeLogs, // Return the list of new medicine type logs
//   };
// }

