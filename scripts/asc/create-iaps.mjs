// Create Ziplark's 3 voluntary sponsorship In-App Purchases in App Store Connect.
// Idempotent: skips products, localizations, and price schedules that already exist.
//
// Usage: node scripts/asc/create-iaps.mjs
import { api, resolveAppId } from './asc.mjs';

const PRODUCTS = [
  {
    productId: 'app.ziplark.tip.coffee',
    name: 'Coffee Tip (Supporter)',
    inAppPurchaseType: 'NON_CONSUMABLE',
    reviewNote:
      'Optional one-time voluntary sponsorship tip. Ziplark is 100% free with all features unlocked. Purchasing this tip permanently unlocks a cosmetic "Supporter" badge and is never required.',
    usaPrice: '0.99',
    localizations: {
      'en-US': {
        name: 'Buy a Coffee',
        description: 'Optional tip for Ziplark. Unlocks Supporter badge.',
      },
      'zh-Hans': {
        name: '请喝杯咖啡',
        description: '自愿赞助支持 Ziplark，点亮支持者徽章。非必须，不影响功能。',
      },
    },
  },
  {
    productId: 'app.ziplark.tip.meal',
    name: 'Lunch Tip (Supporter)',
    inAppPurchaseType: 'NON_CONSUMABLE',
    reviewNote:
      'Optional one-time voluntary sponsorship tip. Ziplark is 100% free with all features unlocked. Purchasing this tip permanently unlocks a cosmetic "Supporter" badge and is never required.',
    usaPrice: '2.99',
    localizations: {
      'en-US': {
        name: 'Buy a Lunch',
        description: 'Optional tip for Ziplark. Unlocks Supporter badge.',
      },
      'zh-Hans': {
        name: '请吃顿工作餐',
        description: '自愿赞助支持 Ziplark，点亮支持者徽章。非必须，不影响功能。',
      },
    },
  },
  {
    productId: 'app.ziplark.tip.feast',
    name: 'Generous Tip (Supporter)',
    inAppPurchaseType: 'NON_CONSUMABLE',
    reviewNote:
      'Optional one-time voluntary sponsorship tip. Ziplark is 100% free with all features unlocked. Purchasing this tip permanently unlocks a cosmetic "Supporter" badge and is never required.',
    usaPrice: '9.99',
    localizations: {
      'en-US': {
        name: 'Generous Support',
        description: 'Optional tip for Ziplark. Unlocks Supporter badge.',
      },
      'zh-Hans': {
        name: '强力支持',
        description: '自愿赞助支持 Ziplark，点亮支持者徽章。非必须，不影响功能。',
      },
    },
  },
];

async function findPricePointId(iapId, usaPrice) {
  let url = `/v2/inAppPurchases/${iapId}/pricePoints?filter[territory]=USA&limit=200`;
  while (url) {
    const res = await api('GET', url);
    const hit = res.data.find((pp) => {
      const p = Number(pp.attributes.customerPrice);
      return Math.abs(p - Number(usaPrice)) < 0.001;
    });
    if (hit) return hit.id;
    const next = res.links?.next;
    url = next ? next.replace('https://api.appstoreconnect.apple.com', '') : null;
  }
  throw new Error(`No USA price point matching $${usaPrice} for IAP ${iapId}`);
}

const appId = await resolveAppId();
const existing = (await api('GET', `/v1/apps/${appId}/inAppPurchasesV2?limit=50`)).data;
const byProductId = new Map(existing.map((d) => [d.attributes.productId, d]));

for (const spec of PRODUCTS) {
  let iap = byProductId.get(spec.productId);
  if (!iap) {
    console.log(`▶ Creating ${spec.productId} (${spec.inAppPurchaseType})…`);
    const created = await api('POST', '/v2/inAppPurchases', {
      data: {
        type: 'inAppPurchases',
        attributes: {
          name: spec.name,
          productId: spec.productId,
          inAppPurchaseType: spec.inAppPurchaseType,
          reviewNote: spec.reviewNote,
        },
        relationships: {
          app: {
            data: { type: 'apps', id: appId },
          },
        },
      },
    });
    iap = created.data;
    console.log(`  ✓ Created id=${iap.id} state=${iap.attributes.state}`);
  } else {
    console.log(`• Exists ${spec.productId} id=${iap.id} state=${iap.attributes.state}`);
  }

  // Localizations
  const locs = (await api('GET', `/v2/inAppPurchases/${iap.id}/inAppPurchaseLocalizations?limit=50`)).data;
  const locMap = new Map(locs.map((l) => [l.attributes.locale, l]));
  for (const [locale, attrs] of Object.entries(spec.localizations)) {
    const ex = locMap.get(locale);
    if (ex) {
      await api('PATCH', `/v1/inAppPurchaseLocalizations/${ex.id}`, {
        data: {
          type: 'inAppPurchaseLocalizations',
          id: ex.id,
          attributes: attrs,
        },
      });
      console.log(`  ✓ Updated localization ${locale}: "${attrs.name}"`);
    } else {
      await api('POST', '/v1/inAppPurchaseLocalizations', {
        data: {
          type: 'inAppPurchaseLocalizations',
          attributes: { locale, ...attrs },
          relationships: {
            inAppPurchaseV2: { data: { type: 'inAppPurchases', id: iap.id } },
          },
        },
      });
      console.log(`  ✓ Added localization ${locale}: "${attrs.name}"`);
    }
  }

  // Availability (all territories)
  try {
    await api('GET', `/v2/inAppPurchases/${iap.id}/inAppPurchaseAvailability`);
    console.log(`  • Availability already configured`);
  } catch {
    try {
      const territories = (await api('GET', '/v1/territories?limit=200')).data.map((t) => ({
        type: 'territories',
        id: t.id,
      }));
      await api('POST', '/v1/inAppPurchaseAvailabilities', {
        data: {
          type: 'inAppPurchaseAvailabilities',
          attributes: { availableInNewTerritories: true },
          relationships: {
            inAppPurchase: { data: { type: 'inAppPurchases', id: iap.id } },
            availableTerritories: { data: territories },
          },
        },
      });
      console.log(`  ✓ Set availability (${territories.length} territories)`);
    } catch (e) {
      console.log(`  ⚠ Availability skipped: ${e.message}`);
    }
  }

  // Price schedule
  let hasPrice = false;
  try {
    const cur = await api('GET', `/v2/inAppPurchases/${iap.id}/iapPriceSchedule?include=manualPrices`);
    hasPrice = (cur?.data?.relationships?.manualPrices?.data?.length || 0) > 0;
  } catch {
    hasPrice = false;
  }

  if (hasPrice) {
    console.log(`  • Price schedule already configured`);
  } else {
    const ppId = await findPricePointId(iap.id, spec.usaPrice);
    await api('POST', '/v1/inAppPurchasePriceSchedules', {
      data: {
        type: 'inAppPurchasePriceSchedules',
        relationships: {
          inAppPurchase: { data: { type: 'inAppPurchases', id: iap.id } },
          baseTerritory: { data: { type: 'territories', id: 'USA' } },
          manualPrices: { data: [{ type: 'inAppPurchasePrices', id: '${price1}' }] },
        },
      },
      included: [
        {
          type: 'inAppPurchasePrices',
          id: '${price1}',
          attributes: { startDate: null },
          relationships: {
            inAppPurchaseV2: { data: { type: 'inAppPurchases', id: iap.id } },
            inAppPurchasePricePoint: { data: { type: 'inAppPurchasePricePoints', id: ppId } },
          },
        },
      ],
    });
    console.log(`  ✓ Set price schedule: USA $${spec.usaPrice} (pricePoint=${ppId})`);
  }
}

console.log('\nDone! Check current IAP list:');
const finalList = (await api('GET', `/v1/apps/${appId}/inAppPurchasesV2?limit=50`)).data;
for (const p of finalList) {
  console.log(`  - ${p.attributes.productId} | id=${p.id} | ${p.attributes.inAppPurchaseType} | state=${p.attributes.state}`);
}
