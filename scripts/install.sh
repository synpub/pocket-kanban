#!/bin/sh
# Installs the command line of Pocket Kanban, which then guides you through the installation of your server.
#
#   curl -fsSL https://github.com/synpub/pocket-kanban/releases/latest/download/install.sh | sh
#
# It writes only in ~/.pocket-kanban, and adds a link in ~/.local/bin if that folder is already in your PATH. It needs
# neither sudo nor Node: it downloads its own copy. To remove everything: rm -r ~/.pocket-kanban ~/.local/bin/pocket-kanban
# (that folder also has the keys to manage your servers).
set -eu
umask 077

fail() {
  printf '\nError: %s\n' "$1" >&2
  exit 1
}

has() { command -v "$1" >/dev/null 2>&1; }

sha256() {
  if has sha256sum; then sha256sum <"$1"
  elif has shasum; then shasum -a 256 <"$1"
  else openssl dgst -sha256 -r <"$1"
  fi | cut -d ' ' -f 1
}

# download <address> <file> <sha256>
download() {
  curl --proto '@PROTOCOLS@' --proto-redir '@PROTOCOLS@' --tlsv1.2 -fL --retry 3 --connect-timeout 20 --progress-bar -o "$2" "$1" ||
    fail "$1 cannot be downloaded. Check your connection, and try again."
  [ "$(sha256 "$2")" = "$3" ] || fail "$1 is not what it should be: nothing was installed. Try again; if it happens again, please report it."
}

find_platform() {
  case "$(uname -s)" in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail 'Pocket Kanban can be installed from macOS and Linux. On Windows, use the Windows Subsystem for Linux (WSL).' ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) cpu=arm64 ;;
    x86_64 | amd64) cpu=x64 ;;
    *) fail "This processor is not supported: $(uname -m)." ;;
  esac
  # A shell for Intel, on a Mac that is not.
  if [ "$os-$cpu" = darwin-x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then cpu=arm64; fi
  if [ "$os" = linux ] && ls /lib/ld-musl-* >/dev/null 2>&1; then
    fail 'This system is based on musl, as Alpine Linux is: there is no official copy of Node for it. Use another computer: the server does not run here anyway.'
  fi
  case "$os-$cpu" in
    darwin-arm64) node_sha=@NODE_DARWIN_ARM64@ ;;
    darwin-x64) node_sha=@NODE_DARWIN_X64@ ;;
    linux-arm64) node_sha=@NODE_LINUX_ARM64@ ;;
    linux-x64) node_sha=@NODE_LINUX_X64@ ;;
  esac
}

install_node() {
  node="$home/node/@NODE_VERSION@"
  if [ -x "$node/bin/node" ]; then return; fi
  name="node-v@NODE_VERSION@-$os-$cpu"
  echo "Downloading Node @NODE_VERSION@..."
  download "@NODE_ADDRESS@/v@NODE_VERSION@/$name.tar.gz" "$tmp/node.tar.gz" "$node_sha"
  mkdir -p "$tmp/node" "$home/node"
  tar -xzf "$tmp/node.tar.gz" -C "$tmp/node" "$name/bin/node" "$name/LICENSE"
  "$tmp/node/$name/bin/node" --version >/dev/null 2>&1 || fail 'Node does not run on this system, which is probably too old. It needs macOS 13.5 or later, or Linux with glibc 2.28 or later.'
  rm -rf "$node"
  mv "$tmp/node/$name" "$node"
}

install_cli() {
  version="$home/versions/@VERSION@"
  if [ ! -f "$version/version.json" ]; then
    echo 'Downloading Pocket Kanban @VERSION@...'
    download '@RELEASES@/download/v@VERSION@/pocket-kanban.tar.gz' "$tmp/cli.tar.gz" @SHA256@
    mkdir -p "$tmp/cli" "$home/versions"
    tar -xzf "$tmp/cli.tar.gz" -C "$tmp/cli"
    rm -rf "$version"
    mv "$tmp/cli" "$version"
  fi
  rm -f "$home/current.new"
  ln -s 'versions/@VERSION@' "$home/current.new"
  rm -f "$home/current"
  mv "$home/current.new" "$home/current"
}

# The command itself, which knows where the rest is.
write_command() {
  mkdir -p "$home/bin"
  quoted=$(printf '%s' "$home" | sed "s/'/'\\\\''/g")
  cat >"$tmp/command" <<END
#!/bin/sh
home='$quoted'
export POCKET_KANBAN_HOME="\$home"
exec "\$home/node/@NODE_VERSION@/bin/node" "\$home/current/cli.mjs" "\$@"
END
  chmod 700 "$tmp/command"
  mv "$tmp/command" "$home/bin/pocket-kanban"

  command="$home/bin/pocket-kanban"
  link="$HOME/.local/bin/pocket-kanban"
  case ":$PATH:" in
    *":$HOME/.local/bin:"*)
      # Never in place of something else.
      if [ -d "$HOME/.local/bin" ] && { [ -L "$link" ] || [ ! -e "$link" ]; }; then
        ln -sf "$command" "$link"
        command=pocket-kanban
      fi
      ;;
  esac
}

main() {
  for needed in curl tar uname cut sed; do has "$needed" || fail "This script needs $needed: install it, and try again."; done
  has sha256sum || has shasum || has openssl || fail 'This script needs sha256sum, shasum or openssl: install one of them, and try again.'
  [ -n "${HOME:-}" ] || fail 'The HOME folder is not set.'
  if [ -n "${SUDO_USER:-}" ]; then fail 'Run it without sudo: it only writes in your own folder.'; fi
  find_platform

  home="${POCKET_KANBAN_HOME:-$HOME/.pocket-kanban}"
  mkdir -p "$home"
  chmod 700 "$home"
  tmp=$(mktemp -d "$home/install.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 1' HUP INT TERM

  install_node
  install_cli
  write_command

  printf '\nPocket Kanban @VERSION@ is installed. The command is:\n\n  %s\n\n' "$command"
  # The questions are asked on the terminal: the input is this script.
  if [ -z "$(ls "$home/servers" 2>/dev/null)" ] && [ -t 1 ] && (: </dev/tty) 2>/dev/null; then
    rm -rf "$tmp"
    "$home/bin/pocket-kanban" install </dev/tty
  else
    printf 'To make your server:\n\n  %s install\n\n' "$command"
  fi
}

# At the end, so that nothing happens if only a part of the script has arrived.
main "$@"
