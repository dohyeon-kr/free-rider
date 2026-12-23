cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.42.0"
  sha256 arm:   "855e7914054792f1b634c01c2aa796658a24532d2f7c92a8c9319412be5b71b1",
         intel: "15bc35e13113eeb8ecc879e974e7095e4bc884b7aa871312f0c047c2491c1bef"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
