import { useCloseOnBack } from '../hooks/useCloseOnBack'

/** Put into a menu, picker or dialog that is open while it is rendered: the back button closes it. */
export default function CloseOnBack({ onClose }: { onClose: () => void }) {
  useCloseOnBack(onClose)
  return null
}
