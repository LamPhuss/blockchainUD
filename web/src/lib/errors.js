// Turn wallet and contract errors into a sentence a buyer can act on.
import { BaseError, ContractFunctionRevertedError, UserRejectedRequestError } from 'viem';

const CONTRACT = {
  NotOpen: 'This is not open right now.',
  InvalidProof: 'This wallet is not on the whitelist (or the list changed). Reload and try again.',
  CapExceeded: 'That is more than this wallet may commit.',
  WrongState: 'This step is not available in the current state.',
  NothingToClaim: 'Nothing to claim for this wallet.',
  PoolNotEmpty: 'A pool for this token already has liquidity, so it cannot launch. Anyone can abort it for refunds.',
  NotCreator: 'Only the creator can do this.',
  InvalidConfig: 'Some settings are not valid. Check caps, times and token amounts.',
  InvalidParams: 'Some settings are not valid. Check the launch window and the creator share (at most 25%).',
  InvalidFee: 'The platform fee changed. Reload the page and try again.',
  WrongPayment: 'The amount sent does not match the price.',
  SoldOut: 'Not enough left to mint that many.',
  OverLimit: 'That is more than this wallet may mint.',
  NotApproved: 'Approve the market for this collection first.',
  NotListed: 'This NFT is not for sale any more.',
  NotTokenOwner: 'You do not own this NFT.',
  NotSealCollection: 'Only Sealpad collections can be listed.',
  Frozen: 'The metadata is frozen.',
  NothingToWithdraw: 'Nothing to withdraw.',
  TransferFailed: 'A BNB transfer failed.',
  OwnableUnauthorizedAccount: 'Only the owner can do this.',
};

export function txErrorMessage(e) {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError)) return 'You cancelled in your wallet.';
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    const name = revert?.data?.errorName;
    if (name && CONTRACT[name]) return CONTRACT[name];
    if (/insufficient funds/i.test(e.message)) return 'Not enough BNB in this wallet for the amount and gas.';
    return e.shortMessage || 'The transaction failed.';
  }
  return e?.message || 'Something went wrong.';
}
