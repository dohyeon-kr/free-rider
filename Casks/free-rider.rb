cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.37.1"
  sha256 arm:   "6eefa54448f34eda55dcd8201717710c4ea96a778308c4b440acdc419a14561e",
         intel: "8ae9ca1dd560bb1577fd8ff764d50ab1ad2b5129906d625fee365ad14ba54c4f"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
