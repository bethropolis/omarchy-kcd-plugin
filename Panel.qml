import QtQuick
import Quickshell
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Kcd.js" as Kcd

// Dashboard panel: auto-selected phone, battery, media card with wave
// seeker, quick-action tiles, version footer.
Panel {
  id: root
  moduleName: "io.github.bethropolis.kcd"
  ipcTarget: "io.github.bethropolis.kcd"
  manageIpc: false

  property var anchorItem: null
  property bool openedFromHotkey: false

  property var hostWidget: null
  readonly property var barIdentity: hostWidget || root

  // All kcd state, processes and timers live in KcdIo; this root keeps
  // chrome and thin wrappers.
  KcdIo {
    id: io
    panelOpen: root.opened
    themeFontFamily: root.contentFontFamily
  }

  // Read-only views the UI sections and BarWidget.qml consume.
  readonly property string barLabel: io.barLabel
  readonly property string barTooltip: io.barTooltip
  readonly property bool liveConnected: io.liveConnected
  readonly property var autoDevice: io.autoDevice
  readonly property string pairedName: io.pairedName
  readonly property string deviceId: io.deviceId
  readonly property string deviceName: io.deviceName
  readonly property int batteryCharge: io.batteryCharge
  readonly property bool batteryCharging: io.batteryCharging
  readonly property var track: io.track
  readonly property double displayPos: io.displayPos
  readonly property double trackLength: io.trackLength
  readonly property string lastSeenText: io.lastSeenText
  readonly property string kcdVersion: io.kcdVersion
  readonly property bool hasTrack: io.hasTrack
  readonly property bool usableArt: io.usableArt
  readonly property bool playing: io.playing
  readonly property string uiState: io.uiState
  readonly property bool pairing: io.pairing
  readonly property string verificationKey: io.verificationKey
  readonly property string pendingPairName: io.pendingPairName
  readonly property string pendingPairId: io.pendingPairId
  readonly property int pendingPairCount: io.pendingPairCount
  readonly property bool pendingPairExpired: io.pendingPairExpired
  readonly property bool acceptChecking: io.acceptChecking
  readonly property string pairNotice: io.pairNotice
  readonly property bool startingDaemon: io.startingDaemon

  // Thin wrappers — functions can't alias.
  function refresh() { io.refresh() }
  function togglePairing() { io.togglePairing() }
  function acceptPendingPair() { io.acceptPendingPair() }
  function rejectPendingPair() { io.rejectPendingPair() }
  function startDaemon() { io.startDaemon() }
  function runTile(tile) { io.runTile(tile) }
  function mediaAction(action) { io.mediaAction(action) }
  function adjustVolume(delta) { io.adjustVolume(delta) }
  function mediaSeek(ms) { io.mediaSeek(ms) }
  // Guard + close here (UI), pick-and-send in io.
  function shareFile() {
    if (root.deviceId === "") return
    root.close()
    io.shareFile(root.deviceId, root.deviceName)
  }

  // Guard + close here (UI), capture-and-send in io.
  function shareScreenshot() {
    if (root.deviceId === "") return
    root.close()
    io.screenshotShare(root.deviceId, root.deviceName)
  }

  // ---- Panel theming (consumed by the UI sections below).
  readonly property color contentForeground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color contentDim: Qt.darker(contentForeground, 1.5)
  readonly property string contentFontFamily: bar ? bar.fontFamily : Style.font.family
  // Probed covering family for icon glyphs; a plain theme font can
  // neither tofu nor mix families.
  readonly property string contentIconFont: io.iconFontFamily

  // Unpair hides behind a header long-press plus confirm: no dashboard
  // affordance.
  property bool unpairConfirmOpen: false

  function requestUnpair() {
    if (root.deviceId === "") return
    root.unpairConfirmOpen = true
  }

  function confirmUnpair() {
    root.unpairConfirmOpen = false
    io.unpairDevice()
  }

  function cancelUnpair() {
    root.unpairConfirmOpen = false
  }

  function open() {
    openedFromHotkey = false
    setCenterHoverRevealSuppressed(false)
    root.controller.show()
    root.refresh()
  }

  function openFromHotkey() {
    openedFromHotkey = true
    root.controller.show()
    root.refresh()
    Qt.callLater(function() {
      if (root.opened) setCenterHoverRevealSuppressed(true)
    })
  }

  function close() {
    setCenterHoverRevealSuppressed(false)
    root.controller.hide()
  }

  function toggle() {
    if (root.opened) root.close()
    else root.openFromHotkey()
  }

  function closeForPopoutSwitch() {
    if (root.controller && typeof root.controller.hide === "function") root.controller.hide()
  }

  function switchPanel(direction) {
    if (root.bar && typeof root.bar.switchPanelFrom === "function")
      return root.bar.switchPanelFrom(root.barIdentity, direction)
    return false
  }

  function setCenterHoverRevealSuppressed(value) {
    if (root.bar && typeof root.bar.setCenterHoverRevealSuppressed === "function")
      root.bar.setCenterHoverRevealSuppressed(value)
    else if (root.bar && "centerHoverRevealSuppressed" in root.bar)
      root.bar.centerHoverRevealSuppressed = value
  }

  // ---- IO: version probe plus the live watch stream.
  Component.onCompleted: root.refresh()


  // Footer gear: edit kcd.toml in Neovim via $TERMINAL (xdg-terminal-exec
  // fallback).
  function openSettings() {
    var term = Quickshell.env("TERMINAL")
    if (!term) term = "xdg-terminal-exec"
    Quickshell.execDetached([term, "nvim", Kcd.configTomlPath(Quickshell.env("HOME"), Quickshell.env("XDG_CONFIG_HOME"))])
  }

  // ================= MAIN INTERFACE =================
  KeyboardPanel {
    id: panel
    anchorItem: root.anchorItem
    owner: root.barIdentity
    bar: root.bar
    open: root.opened
    focusTarget: keyCatcher
    contentWidth: panel.fittedContentWidth(Style.space(400))
    contentHeight: panel.fittedContentHeight(dashColumn.implicitHeight)

    PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      // While the confirm is up it owns the keys, so Escape cancels the
      // dialog instead of closing the panel behind it.
      onCloseRequested: root.unpairConfirmOpen ? root.cancelUnpair() : root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }

      Flickable {
        id: dashScroll
        anchors.fill: parent
        contentWidth: width
        contentHeight: dashColumn.implicitHeight
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        interactive: contentHeight > height

        Column {
          id: dashColumn
          width: dashScroll.width
          spacing: Style.space(12)

          // ---- 1. Header (ready state only)
          PanelHeader {
            width: parent.width
            visible: root.uiState === "ready"
            deviceName: root.deviceName
            liveConnected: root.liveConnected
            batteryCharge: root.batteryCharge
            batteryCharging: root.batteryCharging
            networkTooltip: root.liveConnected
              ? (root.autoDevice && root.autoDevice.signal ? "Phone network: " + root.autoDevice.signal.label : "Phone on local network")
              : "Phone offline"
            lastSeenText: root.lastSeenText
            foreground: root.contentForeground
            fontFamily: root.contentFontFamily
            iconFontFamily: root.contentIconFont
            onUnpairRequested: root.requestUnpair()
          }


          // ---- 2. Compact media card
          MediaCard {
            width: parent.width
            visible: root.uiState === "ready"
            hasTrack: root.hasTrack
            track: root.track
            usableArt: root.usableArt
            playing: root.playing
            canSeek: root.track ? root.track.canSeek !== false : true
            liveConnected: root.liveConnected
            displayPos: root.displayPos
            trackLength: root.trackLength
            foreground: root.contentForeground
            fontFamily: root.contentFontFamily
            iconFontFamily: root.contentIconFont
            onMediaAction: function(action) { root.mediaAction(action) }
            onVolumeAdjust: function(delta) { root.adjustVolume(delta) }
            onMediaSeek: function(ms) { root.mediaSeek(ms) }
          }


          // ---- 3. Quick actions (ready state only)
          QuickActionsRow {
            width: parent.width
            visible: root.uiState === "ready"
            liveConnected: root.liveConnected
            storageMounted: io.storageMounted
            deviceName: root.deviceName
            foreground: root.contentForeground
            fontFamily: root.contentFontFamily
            iconFontFamily: root.contentIconFont
            onTileTapped: function(tile) { root.runTile(tile) }
            onShareRequested: root.shareFile()
            onScreenshotRequested: root.shareScreenshot()
          }

          // ---- State panels (exactly one is ever visible)
          KcdMissing {
            visible: root.uiState === "missing" || root.uiState === "outdated"
            title: root.uiState === "outdated" ? "kcd is too old" : "kcd not installed"
            body: root.uiState === "outdated"
              ? "This plugin needs kcd 2.0.1 or newer. Upgrade kcd, then tap Retry."
              : "This panel needs the kcd daemon. Install it, then tap Retry."
            foreground: root.contentForeground
            fontFamily: root.contentFontFamily
            iconFontFamily: root.contentIconFont
            onRetryRequested: root.refresh()
          }

          KcdUnpaired {
            visible: root.uiState === "down" || root.uiState === "unpaired" || root.uiState === "offline"
            mode: root.uiState === "down" ? "down" : (root.uiState === "offline" ? "offline" : "unpaired")
            // The candidate asking to pair when there is one, else the
            // paired phone the offline copy talks about.
            deviceName: root.pendingPairName !== "" ? root.pendingPairName : root.pairedName
            pairing: root.pairing
            verificationKey: root.verificationKey
            pendingPairId: root.pendingPairId
            acceptEnabled: Kcd.canAcceptPair(root.pendingPairId, root.verificationKey)
              && !root.pendingPairExpired && !root.acceptChecking
            expired: root.pendingPairExpired
            queuedCount: root.pendingPairCount
            pairNotice: root.pairNotice
            startingDaemon: root.startingDaemon
            foreground: root.contentForeground
            fontFamily: root.contentFontFamily
            iconFontFamily: root.contentIconFont
            onRetryRequested: root.refresh()
            onPairRequested: root.togglePairing()
            onDaemonStartRequested: root.startDaemon()
            onAcceptPairRequested: root.acceptPendingPair()
            onRejectPairRequested: root.rejectPendingPair()
          }

          // ---- 4. Footer (live engine version, manifest fallback)
          Item {
            width: parent.width
            height: Math.max(footerLeft.height, footerRight.height)

            Row {
              id: footerLeft
              anchors.left: parent.left
              anchors.verticalCenter: parent.verticalCenter
              spacing: Style.space(8)

              Text {
                id: settingsGlyph
                textFormat: Text.PlainText
                anchors.verticalCenter: parent.verticalCenter
                text: ""
                color: settingsMouse.containsMouse ? root.contentForeground : root.contentDim
                font.family: root.contentIconFont
                font.pixelSize: Style.font.body

                MouseArea {
                  id: settingsMouse
                  anchors.fill: parent
                  hoverEnabled: true
                  cursorShape: Qt.PointingHandCursor
                  onClicked: root.openSettings()
                }

                PanelToolTip {
                  visible: settingsMouse.containsMouse
                  text: "Open kcd.toml in Neovim"
                  fontFamily: root.contentFontFamily
                }
              }
            }

            Text {
              id: footerRight
              textFormat: Text.PlainText
              anchors.right: parent.right
              anchors.verticalCenter: parent.verticalCenter
              text: "kcd " + root.kcdVersion
              color: versionMouse.containsMouse ? root.contentForeground : root.contentDim
              font.family: root.contentFontFamily
              font.pixelSize: Style.font.caption

              MouseArea {
                id: versionMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: Qt.openUrlExternally("https://github.com/bethropolis/kcd")
              }

              PanelToolTip {
                visible: versionMouse.containsMouse
                text: "Open kcd on GitHub"
                fontFamily: root.contentFontFamily
              }
            }
          }
        }
      }

      // Unpair confirm. Cancel stays the default selection, so Enter on an
      // untouched dialog is the safe outcome.
      ConfirmDialog {
        id: unpairConfirm
        anchors.fill: parent
        z: 10
        opened: root.unpairConfirmOpen
        message: "Unpair " + root.deviceName + "? You'll have to accept the pairing on the phone again."
        cancelText: "Cancel"
        confirmText: "Unpair"
        background: root.bar ? root.bar.background : Commons.Color.background
        foreground: root.contentForeground
        selectedBackground: Qt.rgba(root.contentForeground.r, root.contentForeground.g, root.contentForeground.b, 0.08)
        selectedText: Commons.Color.accent
        fontFamily: root.contentFontFamily
        cornerRadius: Style.cornerRadius
        onCanceled: root.cancelUnpair()
        onConfirmed: root.confirmUnpair()
      }
    }
  }
}
