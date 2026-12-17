import { useEffect, useState } from 'react';
import { formatCurrency } from '../../../utils/formatters';
import { themeClasses } from '../../../utils/theme';
import { useSession } from '../../../context/AppContext';

import { useEscapeKey } from '../../../shared/hooks/useEscapeKey';
import RowPreview from './pinshop/RowPreview';
import MyLookTab from './pinshop/MyLookTab';
import ShopTab from './pinshop/ShopTab';
import ShopDeals from './pinshop/ShopDeals';
import GiftDialog from './pinshop/GiftDialog';
import type { ShopPin } from '../../../crews';
import type { Cosmetic } from '../../../constants/cosmetics';
import type { Bundle } from '../../../rules/shop';
import type { StreakSaverPlan } from '../../../rules/economy';
import type { PinAction, GiftTarget } from '../hooks/usePinShop';
import type { CosmeticStyle, CosmeticStyleKey } from '../../../rules/cosmetics';
import { useModalFocus } from '../../../shared/hooks/useModalFocus';
import { pixelatedIfSvg } from '../../../constants/crests';
import PixelIcon from '../../../shared/components/PixelIcon';
import { useSeenFlag } from '../../../shared/hooks/useSeenFlag';
import { useShopDrop } from '../hooks/useShopDrop';
import NewBadge from '../../../shared/components/NewBadge';
import { SHOP_DROP_ID } from '../../../constants/cosmetics';
import { NEVER_DISCOUNTED, shopBudget, splitShopPayment } from '../../../rules/shop';
import { holidaySalePrice } from '../../../rules/holidayEvent';

/** The purchase waiting on the confirm dialog. */
export type PendingPurchase =
  | { type: 'pin'; item: ShopPin; price: number }
  | {
      type: 'cosmetic';
      item: Cosmetic;
      price: number;
      /** The style picked in the shop, saved once it's bought. */ style?: CosmeticStyle;
    }
  | { type: 'bundle'; item: Bundle; price: number; count: number }
  | { type: 'slot'; item: 'achievement' | 'shop'; price: number }
  | { type: 'perk'; item: StreakSaverPlan | 'autopilot'; name: string; price: number };

interface PinShopModalProps {
  onClose: () => void;
  onPurchase: (action: PinAction, payload: unknown, cost?: number) => Promise<void>;
  /** Resolves true once the purchase went through. */
  onPurchaseCosmetic: (cosmeticId: string) => Promise<boolean>;
  onPurchaseBundle: (bundleId: string) => Promise<void>;
  onGiftCosmetic: (target: GiftTarget, recipient: string) => Promise<string | null>;
  onEquipCosmetic: (type: string, cosmeticId: string | null) => Promise<void>;
  onSetCosmeticStyle: <K extends CosmeticStyleKey>(
    key: K,
    value: NonNullable<CosmeticStyle[K]> | null,
  ) => Promise<void>;
  portfolioValue: number;
}

// Customization modal: a live preview of the user's leaderboard row pinned at
// the top, then two tabs — My Look (equip everything you own) and Shop (buy
// cosmetics, pins, slots). The purchase confirm dialog lives here so both tabs
// share it.
const PinShopModal = ({
  onClose,
  onPurchase,
  onPurchaseCosmetic,
  onPurchaseBundle,
  onGiftCosmetic,
  onEquipCosmetic,
  onSetCosmeticStyle,
  portfolioValue,
}: PinShopModalProps) => {
  useEscapeKey(onClose);
  const dialogRef = useModalFocus();
  const { userData } = useSession();
  const [activeTab, setActiveTab] = useState('look');
  // NEW! stays on the Shop tab until every category with new items is opened.
  const { anyNew: shopTabUnseen } = useShopDrop();
  // However it was opened, the Customization buttons' badge has done its job.
  const [, markCustomizeSeen] = useSeenFlag(`customize:${SHOP_DROP_ID}`);
  useEffect(markCustomizeSeen, [markCustomizeSeen]);
  const [confirmPurchase, setConfirmPurchase] = useState<PendingPurchase | null>(null);
  // Cosmetic prices arrive with every discount applied (useShopSelection); the
  // rest arrive at list price, so the holiday sale comes off here, the same
  // way the server's chargeShop takes it off.
  const requestPurchase = (p: PendingPurchase) =>
    setConfirmPurchase(
      p.type === 'cosmetic'
        ? p
        : {
            ...p,
            price: holidaySalePrice(
              p.price,
              userData?.holiday2026?.opened,
              Date.now(),
              p.type === 'pin' && NEVER_DISCOUNTED.includes(p.item.id),
            ),
          },
    );
  const [purchasing, setPurchasing] = useState(false);
  const [gift, setGift] = useState<GiftTarget | null>(null);
  const [tryOn, setTryOn] = useState<Cosmetic[] | null>(null); // shop cosmetics being previewed on the row
  const [tryPin, setTryPin] = useState<ShopPin | null>(null);
  const [previewStyle, setPreviewStyle] = useState<CosmeticStyle | null>(null);

  const { cardClass, textClass, mutedClass, overlayClass, modalShellClass, cardEdgeClass } = themeClasses;
  const cash = userData?.cash || 0;
  const credit = Math.max(0, userData?.shopCredit || 0);
  const budget = shopBudget(userData);
  // How the purchase on the confirm dialog gets paid: credit first, then cash.
  const split = confirmPurchase && credit > 0 ? splitShopPayment(confirmPurchase.price, credit) : null;

  const handleConfirmPurchase = async () => {
    if (!confirmPurchase || purchasing) return;
    setPurchasing(true);
    try {
      if (confirmPurchase.type === 'pin') {
        await onPurchase('buyPin', confirmPurchase.item.id, confirmPurchase.price);
      } else if (confirmPurchase.type === 'slot') {
        await onPurchase('buySlot', confirmPurchase.item, confirmPurchase.price);
      } else if (confirmPurchase.type === 'perk') {
        if (confirmPurchase.item === 'autopilot') await onPurchase('buyAutopilot', null, confirmPurchase.price);
        else await onPurchase('buyStreakSaver', confirmPurchase.item, confirmPurchase.price);
      } else if (confirmPurchase.type === 'cosmetic') {
        const ok = await onPurchaseCosmetic(confirmPurchase.item.id);
        // Keep the style they picked while shopping (Split Flap, Bull / Bear, tint).
        if (ok) {
          for (const [key, value] of Object.entries(confirmPurchase.style || {})) {
            await onSetCosmeticStyle(key as CosmeticStyleKey, (value ?? null) as never);
          }
        }
      } else if (confirmPurchase.type === 'bundle') {
        await onPurchaseBundle(confirmPurchase.item.id);
      }
    } finally {
      setPurchasing(false);
      setConfirmPurchase(null);
    }
  };

  return (
    <div className={`${overlayClass} z-50`} onClick={onClose}>
      <div
        ref={dialogRef}
        className={`${modalShellClass} max-w-2xl overflow-hidden max-h-[90vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className={`p-4 border-b ${cardEdgeClass}`}>
          <div className="flex justify-between items-center">
            <h2 className={`text-lg font-semibold ${textClass}`}>
              <PixelIcon name="palette" className="w-5 h-5 mr-1.5 align-[-3px]" />
              Customization
            </h2>
            <button aria-label="Close" onClick={onClose} className={`p-2 ${mutedClass} hover:text-orange-500 text-xl`}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
          <p className={`text-sm ${mutedClass}`}>
            Cash: <span className="text-orange-500 font-semibold">{formatCurrency(cash)}</span>
            {credit > 0 && (
              <>
                {' '}
                and shop credit: <span className="text-emerald-500 font-semibold">{formatCurrency(credit)}</span>
              </>
            )}
          </p>
        </div>

        <RowPreview portfolioValue={portfolioValue} tryOn={tryOn} tryPin={tryPin} previewStyle={previewStyle} />

        {/* Tabs */}
        <div className={`flex border-b ${cardEdgeClass} mt-3`}>
          {(
            [
              ['look', 'My Look', 'palette', 'ui'],
              ['shop', 'Shop', 'shop', 'discord'],
              ['bundles', 'Bundles', 'gift', 'discord'],
            ] as const
          ).map(([tab, label, icon, set]) => (
            <button
              key={tab}
              onClick={() => {
                setActiveTab(tab);
                setTryOn(null);
                setTryPin(null);
                setPreviewStyle(null);
              }}
              className={`flex-1 py-2 text-xs font-semibold ${
                activeTab === tab ? 'text-orange-500 border-b-2 border-orange-500' : mutedClass
              }`}
            >
              <PixelIcon name={icon} set={set} className="w-4 h-4 mr-1.5 align-[-3px]" />
              <span className="relative">
                {label}
                {tab === 'shop' && shopTabUnseen && <NewBadge className="-top-3 -right-9" />}
              </span>
            </button>
          ))}
        </div>

        {activeTab === 'shop' && (
          <ShopTab
            budget={budget}
            onEquipCosmetic={onEquipCosmetic}
            onSetCosmeticStyle={onSetCosmeticStyle}
            onRequestPurchase={requestPurchase}
            onPinAction={onPurchase}
            onRequestGift={(cosmetic, price) =>
              setGift({ kind: 'cosmetic', id: cosmetic.id, name: cosmetic.name, price })
            }
            onTryOn={setTryOn}
            onTryPin={setTryPin}
            onPreviewStyle={setPreviewStyle}
          />
        )}
        <div className={`flex-1 overflow-y-auto p-4 ${activeTab === 'shop' ? 'hidden' : ''}`}>
          {activeTab === 'look' && (
            <MyLookTab
              onPinAction={onPurchase}
              onEquipCosmetic={onEquipCosmetic}
              onSetCosmeticStyle={onSetCosmeticStyle}
              onClose={onClose}
            />
          )}
          {activeTab === 'bundles' && (
            <div className="space-y-6">
              <ShopDeals
                budget={budget}
                onRequestPurchase={requestPurchase}
                // Bundles arrive at list price; the server's chargeShop takes the holiday sale off gifts too.
                onRequestGift={(g) =>
                  setGift({ ...g, price: holidaySalePrice(g.price, userData?.holiday2026?.opened, Date.now()) })
                }
                onTryOn={setTryOn}
              />
            </div>
          )}
        </div>

        {gift && (
          <GiftDialog
            gift={gift}
            budget={budget}
            onSend={(recipient) => onGiftCosmetic(gift, recipient)}
            onClose={() => setGift(null)}
          />
        )}

        {/* Purchase Confirmation Dialog */}
        {confirmPurchase && (
          <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
            <div className={`${cardClass} border rounded-sm p-6 m-4 max-w-sm`}>
              <h3 className={`text-lg font-semibold ${textClass} mb-3`}>Confirm Purchase</h3>
              <p className={`${mutedClass} mb-4`}>
                {confirmPurchase.type === 'pin' ? (
                  <>
                    Buy{' '}
                    <img
                      src={`/pins/${confirmPurchase.item.image}`}
                      alt={confirmPurchase.item.name}
                      className="w-6 h-6 object-contain inline"
                      style={pixelatedIfSvg(confirmPurchase.item.image)}
                    />{' '}
                    <strong>{confirmPurchase.item.name}</strong> for{' '}
                    <span className="text-orange-500 font-semibold">{formatCurrency(confirmPurchase.price)}</span>?
                  </>
                ) : confirmPurchase.type === 'cosmetic' ? (
                  <>
                    Buy{' '}
                    <span
                      className="inline-block w-3 h-3 rounded-full mx-1 align-middle"
                      style={{ backgroundColor: confirmPurchase.item.color }}
                    />
                    <strong>{confirmPurchase.item.name}</strong> for{' '}
                    <span className="text-orange-500 font-semibold">{formatCurrency(confirmPurchase.price)}</span>?
                  </>
                ) : confirmPurchase.type === 'bundle' ? (
                  <>
                    Buy the <strong>{confirmPurchase.item.name}</strong> bundle ({confirmPurchase.count}{' '}
                    {confirmPurchase.count === 1 ? 'item' : 'items'}) for{' '}
                    <span className="text-orange-500 font-semibold">{formatCurrency(confirmPurchase.price)}</span>?
                  </>
                ) : confirmPurchase.type === 'perk' ? (
                  <>
                    Buy the <strong>{confirmPurchase.name}</strong> for{' '}
                    <span className="text-orange-500 font-semibold">{formatCurrency(confirmPurchase.price)}</span>?
                  </>
                ) : (
                  <>
                    Buy <strong>+1 {confirmPurchase.item === 'achievement' ? 'Achievement' : 'Shop'} Slot</strong> for{' '}
                    <span className="text-orange-500 font-semibold">{formatCurrency(confirmPurchase.price)}</span>?
                  </>
                )}
              </p>
              {confirmPurchase.type === 'perk' && confirmPurchase.item === 'autopilot' && (
                <p className="text-sm font-semibold light:text-red-600 dark:text-red-400 -mt-2 mb-4">
                  Heads up: missions it claims for you do not count toward shop credit milestones or mission
                  achievements. Only missions you finish and claim yourself do. You can switch it off and back on any
                  time under Perks.
                </p>
              )}
              {split && (
                <p className={`text-sm ${mutedClass} -mt-2 mb-4`}>
                  {split.fromCash > 0
                    ? `Paid with ${formatCurrency(split.fromCredit)} of shop credit and ${formatCurrency(split.fromCash)} cash.`
                    : `Paid with shop credit. ${formatCurrency(credit - split.fromCredit)} left after this.`}
                </p>
              )}
              <div className="flex gap-3">
                <button
                  onClick={() => setConfirmPurchase(null)}
                  className="flex-1 py-2 rounded-sm border light:border-amber-200 light:text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                >
                  Cancel
                </button>
                <button
                  onClick={handleConfirmPurchase}
                  disabled={purchasing}
                  className="flex-1 py-2 rounded-sm bg-orange-600 hover:bg-orange-700 text-white font-semibold disabled:opacity-50"
                >
                  {purchasing ? 'Buying…' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PinShopModal;
