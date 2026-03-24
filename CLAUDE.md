# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

NestJS-based web scraper for medex.com.bd (pharmaceutical website). Scrapes herbal medicine data and exports to Excel format. Uses Bright Data's Web Unlocker API to bypass anti-bot protection.

## Development Commands

```bash
# Install dependencies
yarn install

# Development mode with hot reload
yarn run start:dev

# Production build and run
yarn run build
yarn run start:prod

# Testing
yarn run test              # Unit tests
yarn run test:e2e          # End-to-end tests
yarn run test:cov          # Coverage report

# Code quality
yarn run lint              # ESLint with auto-fix
yarn run format            # Prettier formatting
```

## Architecture

### Single-Purpose Application
This is a specialized scraper with minimal NestJS boilerplate:
- **AppController** (`src/app.controller.ts`): Single endpoint `GET /scraper/medicine-data`
- **AppService** (`src/app.service.ts`): Contains all scraping logic in `scrapeAndDownloadExcel()`
- Returns Excel file directly via HTTP response stream

### Scraping Flow
1. Loops through 25 pages of herbal medicines (`?herbal=1&page=${i}`)
2. For each page: Uses Bright Data API to get unblocked HTML → Injects into Puppeteer for parsing
3. Extracts medicine links from `.hoverable-block` elements
4. For each medicine: Fetches detail page → Extracts metadata (name, generic, company, pricing, form, strength)
5. Handles multiple package sizes per medicine (creates separate row for each pricing option)
6. Streams Excel file using ExcelJS directly to response

### Error Handling Strategy
- **Axios Retry**: Configured for 504/500 errors with exponential backoff (1s, 2s, 3s)
- **Manual Retry Loop**: 3 attempts per page/medicine with same backoff
- **Rate Limiting**: 3-8 second random delay between pages
- **Graceful Degradation**: Skips failed pages/medicines, continues scraping

### Bright Data Integration
**Authentication**: Bearer token in Authorization header (hardcoded in service)
**API Endpoint**: `POST https://api.brightdata.com/request`
**Request Format**:
```json
{
  "zone": "test1",
  "url": "<target_url>",
  "format": "raw"
}
```
**Response**: Raw HTML injected into Puppeteer via `page.setContent()`

### Data Extraction Logic

**Price Calculation**:
- `salePrice`: Extracted from page (cleaned, commas removed)
- `purchasePrice`: `salePrice * 0.88` (12% discount)

**Package Handling**:
- Parses formats like `(6 x 10: ৳ 720.00)`, `(20's pack: ৳ 280.00)`, `(1 x 10: ৳ 120.00)`
- `quantityInBox`: Calculated from pack info (special case: `1 x N` → 1, others multiply)
- `volume`: Extracted from label (e.g., "37.5 ml"), filtered out values like "Each device", "Per pack"
- Creates separate row for each pricing option (Unit Price vs volume-based pricing)

**Selectors Used**:
- Product name: `h1.page-heading-1-l` (first text node only)
- Generic: `a[href^="https://medex.com.bd/generics/"]`
- Company: `a[href^="https://medex.com.bd/companies/"]`
- Strength: `div[title="Strength"]`
- Form: `.h1-subtitle[title="Dosage Form"]`
- Packages: `.col-xs-12.packages-wrapper .package-container`

### Excel Output Schema
15 columns: id, productName, generic_id, company_id, verified, generic_name, company_name, salePrice, purchasePrice, strength, form, volume, quantityInBox, medicine, productDetails

## Key Implementation Notes

- **Commented Code**: Legacy scraper for counting medicine types by page (lines 446-605) - used for reconnaissance, not production
- **Hardcoded Values**:
  - 25 pages to scrape (line 64)
  - Bearer token (lines 85, 171)
  - Zone: "test1"
  - `verified: 1`, `medicine: true` in all records
- **Filter**: `?herbal=1` limits to herbal medicines only
- **Timeout**: 120 seconds for both API calls and Puppeteer page loads
- **Headless Mode**: Currently `true` (production-ready)

## Configuration Files

- `nest-cli.json`: Standard NestJS CLI config, source root is `src/`
- `tsconfig.json`: Target ES2023, strict null checks enabled, decorators enabled
- `package.json`: Uses both npm and yarn (lock files present for both)

## API Endpoint Usage

Start the server and navigate to:
```
GET http://localhost:3000/scraper/medicine-data
```
Browser will download `medicines.xlsx` file containing all scraped data.